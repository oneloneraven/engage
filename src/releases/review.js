import { githubCall, installationToken } from "../github/app.js";
import { log } from "../lib/log.js";
import { CoraxiaUnavailable, coraxiaApproval } from "./coraxia.js";
import {
  claimRelease,
  decideRelease,
  expireClaimedRelease,
  getRelease,
  recordApproved,
  unclaimRelease,
} from "./store.js";

const GONE = /^github-(404|422)$/;
const SQUASH_TITLE = /\(#(\d+)\)$/;

/** @typedef {import("./store.js").Release} Release */
/** @typedef {{ DB: import("../lib/db.js").Database, GITHUB_APP_CLIENT_ID?: string, GITHUB_APP_PRIVATE_KEY?: string, CORAXIA_URL?: string, CORAXIA_CLIENT_ID?: string, CORAXIA_CLIENT_SECRET?: string, APP_ENV?: string, RELEASE_VERSION?: string }} ReviewEnv */
/** @typedef {{ number: number, title: string, url: string }} Pull */
/** @typedef {{ conclusion: "success" | "failure" | "pending" | "unknown", url: string | null }} Checks */
/** @typedef {{ html_url: string, event: string, display_title: string, workflow_id: number }} Run */

const DEPENDABOT_UPDATES = "dynamic/dependabot/dependabot-updates";
const INFRA_PATHS = ["infra", ".github/workflows/infra.yml"];
const FAILED = ["failure", "timed_out", "cancelled", "action_required"];

/** @param {string} repo */
const ownerOf = repo => repo.split("/")[0];

/**
 * Rejects a release in GitHub, or approves it only when Coraxia holds an approval for exactly this run attempt and
 * commit. The release is claimed before GitHub is told, so two approvals at once tell it once. A run GitHub no longer
 * waits on is marked expired.
 * @param {ReviewEnv} env
 * @param {string} id
 * @param {"approved" | "rejected"} decision
 * @param {string} actor
 * @param {string} [note]
 * @returns {Promise<Release>}
 */
export async function reviewRelease(env, id, decision, actor, note) {
  const release = await getRelease(env, id);
  if (!release) throw new Error("not-found");
  if (release.state !== "pending") throw new Error("release-not-pending");
  return decision === "approved" ? approveInCoraxia(env, release, actor) : rejectInEngage(env, release, actor, note);
}

/**
 * @param {ReviewEnv} env
 * @param {Release} release
 * @param {string} actor
 * @returns {Promise<Release>}
 */
async function approveInCoraxia(env, release, actor) {
  if (release.runAttempt === null) throw new Error("release-attempt-unknown");
  let approval;
  try {
    approval = await coraxiaApproval(env, release);
  } catch (error) {
    if (error instanceof CoraxiaUnavailable)
      log(env, "warn", "release.coraxia-unavailable", { errorName: error.message });
    throw error;
  }
  if (!approval.approved) throw new Error("release-not-approved-in-coraxia");
  if (approval.sha !== release.sha) throw new Error("release-approval-mismatch");

  const token = await installationToken(env, ownerOf(release.repo));
  await claimRelease(env, release.id, actor);
  try {
    await githubCall("POST", `/repos/${release.repo}/actions/runs/${release.runId}/deployment_protection_rule`, token, {
      environment_name: release.environment,
      state: "approved",
      comment: "Approved in Coraxia",
    });
  } catch (error) {
    if (error instanceof Error && GONE.test(error.message)) {
      await expireClaimedRelease(env, release.id);
      throw new Error("release-expired");
    }
    await unclaimRelease(env, release.id);
    throw error;
  }
  await recordApproved(env, release.id, actor);
  return /** @type {Release} */ (await getRelease(env, release.id));
}

/**
 * @param {ReviewEnv} env
 * @param {Release} release
 * @param {string} actor
 * @param {string} [note]
 * @returns {Promise<Release>}
 */
async function rejectInEngage(env, release, actor, note) {
  try {
    await githubCall(
      "POST",
      `/repos/${release.repo}/actions/runs/${release.runId}/deployment_protection_rule`,
      await installationToken(env, ownerOf(release.repo)),
      {
        environment_name: release.environment,
        state: "rejected",
        comment: note ? `Rejected in Engage: ${note}` : "Rejected in Engage",
      },
    );
  } catch (error) {
    if (error instanceof Error && GONE.test(error.message)) {
      await decideRelease(env, release.id, "expired", "github");
      throw new Error("release-expired");
    }
    throw error;
  }
  return decideRelease(env, release.id, "rejected", actor, note);
}

/**
 * The PRs since the last release that went out to this environment, the commit's checks, whether it redeploys a
 * commit that's already out, and the title its run was started with by hand. A redeploy sends out no PRs, and an
 * infrastructure release only those that changed it. GitHub being down degrades this to "unknown" rather than hiding
 * the release.
 * @param {ReviewEnv} env
 * @param {Release} release
 * @returns {Promise<{ pulls: Pull[], checks: Checks, redeploy: boolean, reason: string | null }>}
 */
export async function releaseContext(env, release) {
  const redeploy = await isRedeploy(env, release);
  try {
    const token = await installationToken(env, ownerOf(release.repo));
    const run = /** @type {Run} */ (
      await githubCall("GET", `/repos/${release.repo}/actions/runs/${release.runId}`, token)
    );
    const [pulls, checks] = await Promise.all([
      redeploy ? [] : pullsSince(env, release, token),
      checksFor(release, run, token),
    ]);
    return { pulls, checks, redeploy, reason: await reasonFor(release, run, token) };
  } catch (error) {
    log(env, "warn", "release.context-failed", { errorName: error instanceof Error ? error.name : "unknown" });
    return { pulls: [], checks: { conclusion: "unknown", url: null }, redeploy, reason: null };
  }
}

/**
 * The title a run was started with by hand, when it isn't just its workflow's name. A run's own name is its
 * `run-name`, so the workflow is read for its name.
 * @param {Release} release
 * @param {Run} run
 * @param {string} token
 * @returns {Promise<string | null>}
 */
async function reasonFor(release, run, token) {
  if (run.event !== "workflow_dispatch") return null;
  const workflow = /** @type {{ name: string }} */ (
    await githubCall("GET", `/repos/${release.repo}/actions/workflows/${run.workflow_id}`, token)
  );
  return run.display_title === workflow.name ? null : run.display_title;
}

/**
 * Whether an earlier release of the same commit was approved for the same environment.
 * @param {ReviewEnv} env
 * @param {Release} release
 * @returns {Promise<boolean>}
 */
async function isRedeploy(env, release) {
  const earlier = await env.DB.prepare(
    `SELECT 1 FROM releases WHERE repo = ? AND environment = ? AND sha = ? AND state = 'approved'
     AND (created_at < ? OR (created_at = ? AND id < ?)) LIMIT 1`,
  )
    .bind(release.repo, release.environment, release.sha, release.createdAt, release.createdAt, release.id)
    .first();
  return earlier !== null;
}

/**
 * @param {ReviewEnv} env
 * @param {Release} release
 * @param {string} token
 * @returns {Promise<Pull[]>}
 */
async function pullsSince(env, release, token) {
  const previous = await env.DB.prepare(
    `SELECT sha FROM releases WHERE repo = ? AND environment = ? AND state = 'approved' AND sha != ?
     ORDER BY created_at DESC, id DESC LIMIT 1`,
  )
    .bind(release.repo, release.environment, release.sha)
    .first();
  if (!previous) return [];
  const [compare, infra] = await Promise.all([
    /** @type {Promise<{ commits: { sha: string, commit: { message: string } }[] }>} */ (
      githubCall("GET", `/repos/${release.repo}/compare/${previous.sha}...${release.sha}`, token)
    ),
    release.environment === "infra" ? infraCommits(release, token) : null,
  ]);
  return compare.commits.flatMap(({ sha, commit }) => {
    if (infra && !infra.has(sha)) return [];
    const title = commit.message.split("\n")[0].trim();
    const number = SQUASH_TITLE.exec(title)?.[1];
    if (!number) return [];
    return [
      {
        number: Number(number),
        title: title.replace(SQUASH_TITLE, "").trim(),
        url: `https://github.com/${release.repo}/pull/${number}`,
      },
    ];
  });
}

/**
 * The latest commits that changed the infrastructure or the workflow that applies it.
 * @param {Release} release
 * @param {string} token
 * @returns {Promise<Set<string>>}
 */
async function infraCommits(release, token) {
  const touched = await Promise.all(
    INFRA_PATHS.map(path => {
      const query = new URLSearchParams({ sha: release.sha, path, per_page: "100" });
      return /** @type {Promise<{ sha: string }[]>} */ (
        githubCall("GET", `/repos/${release.repo}/commits?${query}`, token)
      );
    }),
  );
  return new Set(touched.flat().map(({ sha }) => sha));
}

/**
 * @param {Release} release
 * @param {Run} run
 * @param {string} token
 * @returns {Promise<Checks>}
 */
async function checksFor(release, run, token) {
  const [runs, workflows] = await Promise.all([
    /** @type {Promise<{ check_runs: { status: string, conclusion: string | null, details_url?: string | null, check_suite?: { id: number } | null }[] }>} */ (
      githubCall("GET", `/repos/${release.repo}/commits/${release.sha}/check-runs?per_page=100`, token)
    ),
    /** @type {Promise<{ workflow_runs: { check_suite_id: number, path: string }[] }>} */ (
      githubCall("GET", `/repos/${release.repo}/actions/runs?head_sha=${release.sha}&per_page=100`, token)
    ),
  ]);
  const waitingRun = `/actions/runs/${release.runId}/`;
  // GitHub runs Dependabot's update jobs against the default branch's head, so their failures aren't the release's.
  const dependabot = new Set(
    workflows.workflow_runs.filter(w => w.path === DEPENDABOT_UPDATES).map(w => w.check_suite_id),
  );
  const checks = runs.check_runs.filter(
    check => !check.details_url?.includes(waitingRun) && !dependabot.has(check.check_suite?.id ?? -1),
  );
  if (checks.length === 0) return { conclusion: "unknown", url: run.html_url };
  const failed = checks.find(check => FAILED.includes(check.conclusion ?? ""));
  if (failed) return { conclusion: "failure", url: failed.details_url ?? run.html_url };
  const finished = checks.every(check => check.status === "completed");
  return { conclusion: finished ? "success" : "pending", url: run.html_url };
}
