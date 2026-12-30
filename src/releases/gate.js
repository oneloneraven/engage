import { notifyRelease } from "../notifications/notify.js";
import { githubCall, installationToken } from "../github/app.js";
import { json } from "../lib/http.js";
import { log } from "../lib/log.js";
import { getProduct } from "../registry.js";
import { promotedTags } from "./promote.js";
import { gatedRepo } from "./registry.js";
import { createRelease } from "./store.js";

const CALLBACK = /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/deployment_protection_rule$/;
const NO_TAGS = { promoteTag: null, alphaTag: null };

/**
 * @typedef {{
 *   action?: string,
 *   environment?: string,
 *   deployment_callback_url?: string,
 *   deployment?: { sha?: string, ref?: string },
 *   repository?: { full_name?: string },
 *   installation?: { id?: number },
 * }} ProtectionRulePayload
 */

/**
 * The attempt of a run and the tags it promotes, read with the App. GitHub being unreadable gives nulls: the release and
 * its ping matter more.
 * @param {Parameters<typeof installationToken>[0] & { APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {string} repo
 * @param {number} runId
 * @param {string} product
 * @returns {Promise<{ attempt: number | null, promoteTag: string | null, alphaTag: string | null }>}
 */
async function runDetails(env, repo, runId, product) {
  try {
    const token = await installationToken(env, repo.split("/")[0]);
    const run = /** @type {Parameters<typeof promotedTags>[0] & { run_attempt?: unknown } | null} */ (
      await githubCall("GET", `/repos/${repo}/actions/runs/${runId}`, token)
    );
    const tags = run ? promotedTags(run) : NO_TAGS;
    if (typeof run?.run_attempt === "number" && Number.isInteger(run.run_attempt) && run.run_attempt > 0) {
      return { attempt: run.run_attempt, ...tags };
    }
    log(env, "warn", "release.attempt-unknown", { product, errorName: "no-attempt" });
    return { attempt: null, ...tags };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    log(env, "warn", "release.attempt-unknown", {
      product,
      errorName: /^github-[a-z0-9-]+$/.test(message) ? message : "unreachable",
    });
  }
  return { attempt: null, ...NO_TAGS };
}

/**
 * GitHub asks Engage to approve a deployment. A gated repository and environment become a pending release and a
 * content-free ping; anything else is acknowledged and ignored, so other repositories can't fill the list.
 * @param {{ DB: import("../lib/db.js").Database, ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string, GITHUB_APP_CLIENT_ID?: string, GITHUB_APP_PRIVATE_KEY?: string }} env
 * @param {ProtectionRulePayload} payload
 * @returns {Promise<Response>}
 */
export async function handleProtectionRule(env, payload) {
  if (payload.action !== "requested") return new Response(null, { status: 204 });
  const repo = payload.repository?.full_name;
  const environment = payload.environment;
  if (!repo || !environment) return json({ error: "invalid-body" }, 400);
  const gated = await gatedRepo(env, repo);
  if (!gated?.environments.includes(environment)) return new Response(null, { status: 204 });

  const runId = CALLBACK.exec(payload.deployment_callback_url ?? "")?.[1];
  const sha = payload.deployment?.sha;
  const installationId = payload.installation?.id;
  if (!runId || !sha || typeof installationId !== "number") return json({ error: "invalid-body" }, 400);

  const details = await runDetails(env, gated.repo, Number(runId), gated.product);
  const { id, created } = await createRelease(env, {
    repo: gated.repo,
    product: gated.product,
    environment,
    sha,
    ref: payload.deployment?.ref ?? null,
    runId: Number(runId),
    runAttempt: details.attempt,
    promoteTag: details.promoteTag,
    alphaTag: details.alphaTag,
    callbackUrl: /** @type {string} */ (payload.deployment_callback_url),
    installationId,
  });
  if (created) {
    const product = await getProduct(env, gated.product);
    if (product) await notifyRelease(env, product, id);
  }
  return new Response(null, { status: 204 });
}
