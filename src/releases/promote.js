import { recordAudit } from "../audit.js";
import { githubCall, promoteToken } from "../github/app.js";
import { partsOf } from "../signals/parts.js";
import { gatedRepo } from "./registry.js";
import { getRelease } from "./store.js";

const WORKFLOW_PATH = /^\.github\/workflows\/promote\.yml(@.+)?$/;
const CLAIM_MS = 10 * 60_000;
const APPROVED_MS = 30 * 60_000;
const TITLE = /^Promote (v\d+\.\d+\.\d+)$/;

/**
 * The tag a run promotes, or null. Only a manual run of the Promote workflow, titled exactly `Promote <tag>` and run on
 * that tag, counts; anything else gets no shortcut.
 * @param {{ event?: unknown, path?: unknown, display_title?: unknown, head_branch?: unknown }} run
 * @returns {string | null}
 */
export function promoteTagOf(run) {
  if (run.event !== "workflow_dispatch") return null;
  if (typeof run.path !== "string" || !WORKFLOW_PATH.test(run.path)) return null;
  if (typeof run.display_title !== "string") return null;
  const tag = TITLE.exec(run.display_title)?.[1];
  return tag && run.head_branch === tag ? tag : null;
}

/**
 * @typedef {Parameters<typeof promoteToken>[0] & { DB: import("../lib/db.js").Database, ADMIN_HOST?: string, CORAXIA_URL?: string }} PromoteStartEnv
 */

/**
 * Starts the Promote workflow for a part's beta, from the stored versions alone: nothing the browser sends decides the
 * tag. A Promote already waiting for that tag, or approved in the last half hour while versions catch up, is returned instead of starting another, and one started in the last ten minutes
 * is claimed so a second request can't dispatch again before GitHub's request for the run arrives.
 * @param {PromoteStartEnv} env
 * @param {string} actor
 * @param {string} slug
 * @param {string} partId
 * @returns {Promise<{ release: import("./store.js").Release | null, tag: string, started: boolean }>}
 */
export async function startPromote(env, actor, slug, partId) {
  const product = await env.DB.prepare("SELECT parts FROM products WHERE slug = ?").bind(slug).first();
  const part = product && partsOf(product.parts).find(candidate => candidate.id === partId);
  if (!part) throw new Error("not-found");
  if (!part.versions) throw new Error("no-release-source");
  if (!part.versions.promote) throw new Error("not-promotable");
  const { repo } = part.versions;

  const { results } = await env.DB.prepare(
    "SELECT environment, version FROM deployed_versions WHERE product = ? AND part = ?",
  )
    .bind(slug, partId)
    .all();
  const beta = results.find(row => row.environment === "beta")?.version;
  const production = results.find(row => row.environment === "production")?.version;
  if (typeof beta !== "string" || beta === production) throw new Error("nothing-to-promote");

  const gated = await gatedRepo(env, repo);
  if (!gated) throw new Error("repo-not-gated");

  const waiting = await env.DB.prepare(
    `SELECT id FROM releases WHERE lower(repo) = lower(?) AND promote_tag = ?
       AND (state = 'pending' OR (state = 'approved' AND decided_at > ?)) LIMIT 1`,
  )
    .bind(gated.repo, beta, new Date(Date.now() - APPROVED_MS).toISOString())
    .first();
  if (waiting) return { release: await getRelease(env, String(waiting.id)), tag: beta, started: false };

  const now = Date.now();
  const claimed = await env.DB.prepare(
    `INSERT INTO promote_requests (repo, tag, requested_at) VALUES (?, ?, ?)
     ON CONFLICT (repo, tag) DO UPDATE SET requested_at = excluded.requested_at WHERE promote_requests.requested_at < ?
     RETURNING repo`,
  )
    .bind(gated.repo, beta, new Date(now).toISOString(), new Date(now - CLAIM_MS).toISOString())
    .first();
  if (!claimed) return { release: null, tag: beta, started: false };

  try {
    const token = await promoteToken(env, gated.repo);
    await githubCall("POST", `/repos/${gated.repo}/actions/workflows/promote.yml/dispatches`, token, {
      ref: beta,
      inputs: { tag: beta },
    });
  } catch (error) {
    await env.DB.prepare("DELETE FROM promote_requests WHERE repo = ? AND tag = ?").bind(gated.repo, beta).run();
    throw new Error(promoteFailure(error));
  }
  await recordAudit(env, {
    actor,
    action: "release.promote-requested",
    targetType: "product",
    targetId: slug,
    detail: { repo: gated.repo, tag: beta },
  });
  return { release: null, tag: beta, started: true };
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
