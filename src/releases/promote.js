import { recordAudit } from "../audit.js";
import { githubCall, promoteToken } from "../github/app.js";
import { partsOf } from "../signals/parts.js";
import { alphaStateOf } from "../signals/play.js";
import { gatedRepo } from "./registry.js";
import { getRelease } from "./store.js";

export const CLAIM_MS = 10 * 60_000;

/**
 * Where a release can be promoted to: its workflow, how a run of it is titled, the column its waiting release is found
 * by, what claims a request, and how long after approval it still counts as under way. An Alpha run that failed can be
 * tried again straight away, because the workflow itself refuses a version testers already have.
 */
export const TARGETS = {
  production: {
    workflow: "promote.yml",
    title: /^Promote (v\d+\.\d+\.\d+)$/,
    column: "promote_tag",
    claim: (/** @type {string} */ tag) => tag,
    approvedMs: 30 * 60_000,
    action: "release.promote-requested",
  },
  alpha: {
    workflow: "promote-alpha.yml",
    title: /^Promote (v\d+\.\d+\.\d+) to Alpha$/,
    column: "alpha_tag",
    claim: (/** @type {string} */ tag) => `${tag} to Alpha`,
    approvedMs: 0,
    action: "release.alpha-requested",
  },
};

/** @typedef {keyof typeof TARGETS} PromoteTarget */

/**
 * The tag a run promotes to a target, or null. Only a manual run of that target's workflow, titled exactly as it titles
 * itself and run on that tag, counts; anything else gets no shortcut.
 * @param {PromoteTarget} target
 * @param {{ event?: unknown, path?: unknown, display_title?: unknown, head_branch?: unknown }} run
 * @returns {string | null}
 */
function tagOf(target, run) {
  const { workflow, title } = TARGETS[target];
  if (run.event !== "workflow_dispatch") return null;
  if (typeof run.path !== "string" || run.path.split("@")[0] !== `.github/workflows/${workflow}`) return null;
  if (typeof run.display_title !== "string") return null;
  const tag = title.exec(run.display_title)?.[1];
  return tag && run.head_branch === tag ? tag : null;
}

/**
 * The tag a run promotes to everyone, or to the Alpha. At most one is set.
 * @param {Parameters<typeof tagOf>[1]} run
 */
export const promotedTags = run => ({ promoteTag: tagOf("production", run), alphaTag: tagOf("alpha", run) });

/**
 * @typedef {Parameters<typeof promoteToken>[0] & { DB: import("../lib/db.js").Database, ADMIN_HOST?: string, CORAXIA_URL?: string }} PromoteStartEnv
 */

/** @param {PromoteStartEnv} env @param {string} slug @param {string} partId @param {string} tag */
async function testersHave(env, slug, partId, tag) {
  const row = await env.DB.prepare("SELECT * FROM play_versions WHERE product = ? AND part = ?")
    .bind(slug, partId)
    .first();
  return alphaStateOf(row, tag, new Date()).status === "released";
}

/**
 * Starts the workflow that promotes a part to a target, from the stored versions alone: nothing the browser sends
 * decides the tag. To everyone goes the beta; to the Alpha goes the newest approved release, whether or not everyone has
 * it. A Promote already waiting for that tag, or approved to everyone in the last half hour while versions catch up, is
 * returned instead of starting another, and one started in the last ten minutes is claimed so a second request can't
 * dispatch again before GitHub's request for the run arrives. A version testers haven't had goes to everyone only when
 * that was asked for.
 * @param {PromoteStartEnv} env
 * @param {string} actor
 * @param {string} slug
 * @param {string} partId
 * @param {PromoteTarget} target
 * @param {boolean} [skipAlpha] releases to everyone a version that testers haven't had
 * @returns {Promise<{ release: import("./store.js").Release | null, tag: string, started: boolean }>}
 */
export async function startPromote(env, actor, slug, partId, target, skipAlpha = false) {
  const { workflow, column, claim, approvedMs, action } = TARGETS[target];
  const product = await env.DB.prepare("SELECT parts FROM products WHERE slug = ?").bind(slug).first();
  const part = product && partsOf(product.parts).find(candidate => candidate.id === partId);
  if (!part) throw new Error("not-found");
  if (!part.versions) throw new Error("no-release-source");
  if (!(target === "alpha" ? part.versions.alpha : part.versions.promote)) throw new Error("not-promotable");
  const { repo } = part.versions;

  const { results } = await env.DB.prepare(
    "SELECT environment, version FROM deployed_versions WHERE product = ? AND part = ?",
  )
    .bind(slug, partId)
    .all();
  const beta = results.find(row => row.environment === "beta")?.version;
  const production = results.find(row => row.environment === "production")?.version;
  if (target === "production" && (typeof beta !== "string" || beta === production))
    throw new Error("nothing-to-promote");
  const tag = beta ?? production;
  if (typeof tag !== "string") throw new Error("no-release-source");
  const untested = target === "production" && part.versions.alpha && !(await testersHave(env, slug, partId, tag));
  if (untested && !skipAlpha) throw new Error("not-been-to-alpha");

  const gated = await gatedRepo(env, repo);
  if (!gated) throw new Error("repo-not-gated");

  const waiting = await env.DB.prepare(
    `SELECT id FROM releases WHERE lower(repo) = lower(?) AND ${column} = ?
       AND (state = 'pending' OR (state = 'approved' AND decided_at > ?)) LIMIT 1`,
  )
    .bind(gated.repo, tag, new Date(Date.now() - approvedMs).toISOString())
    .first();
  if (waiting) return { release: await getRelease(env, String(waiting.id)), tag, started: false };

  const now = Date.now();
  const claimed = await env.DB.prepare(
    `INSERT INTO promote_requests (repo, tag, requested_at) VALUES (?, ?, ?)
     ON CONFLICT (repo, tag) DO UPDATE SET requested_at = excluded.requested_at WHERE promote_requests.requested_at < ?
     RETURNING repo`,
  )
    .bind(gated.repo, claim(tag), new Date(now).toISOString(), new Date(now - CLAIM_MS).toISOString())
    .first();
  if (!claimed) return { release: null, tag, started: false };

  try {
    const token = await promoteToken(env, gated.repo);
    await githubCall("POST", `/repos/${gated.repo}/actions/workflows/${workflow}/dispatches`, token, {
      ref: tag,
      inputs: { tag },
    });
  } catch (error) {
    await env.DB.prepare("DELETE FROM promote_requests WHERE repo = ? AND tag = ?").bind(gated.repo, claim(tag)).run();
    throw new Error(promoteFailure(error));
  }
  await recordAudit(env, {
    actor,
    action,
    targetType: "product",
    targetId: slug,
    detail: { repo: gated.repo, tag, ...(untested && { skippedAlpha: true }) },
  });
  return { release: null, tag, started: true };
}

/**
 * A stable error code for a GitHub failure, so a status or body never reaches the browser.
 * @param {unknown} error
 */
function promoteFailure(error) {
  const message = error instanceof Error ? error.message : "";
  if (message === "promote-app-not-configured") return message;
  if (message === "github-404" || message === "github-422") return "promote-unavailable";
  return /^github-\d+$/.test(message) ? message : "promote-failed";
}
