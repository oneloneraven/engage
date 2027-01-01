import { githubCall, installationToken } from "../github/app.js";
import { log } from "../lib/log.js";
import { getRelease, listGoingOut, recordOutcome } from "./store.js";

/**
 * @typedef {Parameters<typeof installationToken>[0] & { DB: import("../lib/db.js").Database, APP_ENV?: string, RELEASE_VERSION?: string }} OutcomeEnv
 * @typedef {import("./store.js").Release} Release
 * @typedef {"approved" | "deploying" | "live" | "failed"} Step
 */

/**
 * How far an approved release has got, read from its run on GitHub and recorded once the run has finished.
 * @param {OutcomeEnv} env
 * @param {Release} release
 * @returns {Promise<Step>}
 */
async function checkRun(env, release) {
  const token = await installationToken(env, release.repo.split("/")[0]);
  const attempt = release.runAttempt === null ? "" : `/attempts/${release.runAttempt}`;
  const run = /** @type {{ status?: string, conclusion?: string | null, updated_at?: string }} */ (
    await githubCall("GET", `/repos/${release.repo}/actions/runs/${release.runId}${attempt}`, token)
  );
  if (run.status !== "completed") return run.status === "in_progress" ? "deploying" : "approved";
  const outcome = run.conclusion === "success" ? "live" : "failed";
  await recordOutcome(env, release.id, outcome, run.updated_at ?? new Date().toISOString());
  return outcome;
}

/**
 * A release and how far it has got, or a null step when it isn't approved. One whose run GitHub can't be read for
 * counts as approved.
 * @param {OutcomeEnv} env
 * @param {string} id
 * @returns {Promise<{ release: Release, step: Step | null }>}
 */
export async function releaseProgress(env, id) {
  const release = await getRelease(env, id);
  if (!release) throw new Error("not-found");
  if (release.state !== "approved") return { release, step: null };
  if (release.outcome) return { release, step: release.outcome };
  try {
    const step = await checkRun(env, release);
    return { release: /** @type {Release} */ (await getRelease(env, id)), step };
  } catch (error) {
    unread(env, release, error);
    return { release, step: "approved" };
  }
}

/** @param {OutcomeEnv} env @param {Release} release @param {unknown} error */
function unread(env, release, error) {
  const message = error instanceof Error ? error.message : "";
  log(env, "warn", "release.run-unread", {
    product: release.product,
    errorName: /^github-[a-z0-9-]+$/.test(message) ? message : "unreachable",
  });
}

/**
 * Records how every release on its way out ended, so a failure is known with no page open.
 * @param {OutcomeEnv} env
 * @param {Date} _now
 */
export async function refreshOutcomes(env, _now) {
  for (const release of await listGoingOut(env)) {
    try {
      await checkRun(env, release);
    } catch (error) {
      unread(env, release, error);
    }
  }
}
