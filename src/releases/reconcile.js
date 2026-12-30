import { notifyRelease } from "../notifications/notify.js";
import { githubCall, installationId, installationToken } from "../github/app.js";
import { log } from "../lib/log.js";
import { getProduct } from "../registry.js";
import { promotedTags } from "./promote.js";
import { listGatedRepos } from "./registry.js";
import { createRelease, decideRelease } from "./store.js";

/**
 * @typedef {Parameters<typeof installationToken>[0] & {
 *   DB: import("../lib/db.js").Database, ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string,
 * }} ReconcileEnv
 */
/** @typedef {{ id: number, head_sha: string, head_branch?: string | null, run_attempt?: unknown, event?: unknown, path?: unknown, display_title?: unknown }} WaitingRun */

/**
 * Whether the run already has a release for this environment and attempt, in any state. A release with no known
 * attempt counts for every attempt, so a decided one is never asked for again.
 * @param {ReconcileEnv} env
 * @param {number} runId
 * @param {string} environment
 * @param {number | null} attempt
 */
async function alreadyRecorded(env, runId, environment, attempt) {
  const row = await env.DB.prepare(
    "SELECT 1 AS found FROM releases WHERE run_id = ? AND environment = ? AND (run_attempt IS NULL OR run_attempt IS ?) LIMIT 1",
  )
    .bind(runId, environment, attempt)
    .first();
  return Boolean(row);
}

/**
 * Expires every pending release of the repository whose run is no longer waiting, once GitHub confirms the run
 * completed or no longer exists. A run GitHub can't be read for leaves its releases as they are.
 * @param {ReconcileEnv} env
 * @param {import("./registry.js").GatedRepo} gated
 * @param {string} token
 * @param {Set<number>} waitingIds
 */
async function expireFinished(env, gated, token, waitingIds) {
  const { results } = await env.DB.prepare("SELECT id, run_id FROM releases WHERE repo = ? AND state = 'pending'")
    .bind(gated.repo)
    .all();
  /** @type {Map<number, boolean>} */
  const finished = new Map();
  for (const row of /** @type {{ id: string, run_id: number }[]} */ (results)) {
    if (waitingIds.has(row.run_id)) continue;
    let isFinished = finished.get(row.run_id);
    if (isFinished === undefined) {
      try {
        const current = /** @type {{ status?: string }} */ (
          await githubCall("GET", `/repos/${gated.repo}/actions/runs/${row.run_id}`, token)
        );
        isFinished = current.status === "completed";
      } catch (error) {
        isFinished = error instanceof Error && error.message === "github-404";
      }
      finished.set(row.run_id, isFinished);
    }
    if (!isFinished) continue;
    try {
      await decideRelease(env, row.id, "expired", "github");
    } catch {
      continue;
    }
    log(env, "info", "release.expired-run-completed", { repo: gated.repo, runId: row.run_id });
  }
}

/**
 * @param {ReconcileEnv} env
 * @param {import("./registry.js").GatedRepo} gated
 * @returns {Promise<number>} how many pending releases were recorded
 */
async function reconcileRepo(env, gated) {
  const owner = gated.repo.split("/")[0];
  const token = await installationToken(env, owner);
  const id = await installationId(env, owner);
  const { workflow_runs: runs = [] } = /** @type {{ workflow_runs?: WaitingRun[] }} */ (
    await githubCall("GET", `/repos/${gated.repo}/actions/runs?status=waiting&per_page=100`, token)
  );
  await expireFinished(env, gated, token, new Set(runs.map(run => run.id)));
  let recorded = 0;
  for (const run of runs) {
    const pending = /** @type {{ environment?: { name?: string } }[]} */ (
      await githubCall("GET", `/repos/${gated.repo}/actions/runs/${run.id}/pending_deployments`, token)
    );
    const attempt =
      typeof run.run_attempt === "number" && Number.isInteger(run.run_attempt) && run.run_attempt > 0
        ? run.run_attempt
        : null;
    for (const entry of pending ?? []) {
      const environment = entry.environment?.name;
      if (!environment || !gated.environments.includes(environment)) continue;
      if (await alreadyRecorded(env, run.id, environment, attempt)) continue;
      const { id: releaseId, created } = await createRelease(env, {
        repo: gated.repo,
        product: gated.product,
        environment,
        sha: run.head_sha,
        ref: run.head_branch ?? null,
        runId: run.id,
        runAttempt: attempt,
        ...promotedTags(run),
        callbackUrl: `https://api.github.com/repos/${gated.repo}/actions/runs/${run.id}/deployment_protection_rule`,
        installationId: id,
      });
      if (!created) continue;
      recorded += 1;
      log(env, "warn", "release.reconciled", { product: gated.product });
      const product = await getProduct(env, gated.product);
      if (product) await notifyRelease(env, product, releaseId);
    }
  }
  return recorded;
}

/**
 * GitHub sometimes never delivers deployment_protection_rule, leaving a run waiting on an environment only Engage's
 * App can approve. Asks GitHub for waiting runs of every gated repository and records the ones Engage never heard of.
 * @param {ReconcileEnv} env
 * @param {Date} _now
 */
export async function reconcileReleases(env, _now) {
  for (const gated of await listGatedRepos(env)) {
    try {
      await reconcileRepo(env, gated);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      log(env, "warn", "release.reconcile-failed", {
        product: gated.product,
        errorName: /^github-[a-z0-9-]+$/.test(message) ? message : "unreachable",
      });
    }
  }
}
