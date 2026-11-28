import { serviceIdentity } from "../lib/access.js";
import { forbidden, json } from "../lib/http.js";

const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const ID = /^[1-9][0-9]{0,14}$/;
const ENVIRONMENTS = ["production", "infra"];

/**
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   ACCESS_TEAM_DOMAIN?: string,
 *   ACCESS_RELEASES_AUD?: string,
 *   RELEASES_CLIENT_ID?: string,
 * }} ReleasesApprovedEnv
 */

/**
 * Whether a release for exactly this run attempt is approved, for Guardian's Access service token only.
 * @param {Request} request
 * @param {ReleasesApprovedEnv} env
 * @param {{ fetchImpl?: typeof fetch, nowS?: number }} [options]
 * @returns {Promise<Response>}
 */
export async function routeApprovedRelease(request, env, options) {
  const target = { aud: env.ACCESS_RELEASES_AUD, clientId: env.RELEASES_CLIENT_ID };
  if (!env.ACCESS_TEAM_DOMAIN || !target.aud || !target.clientId) return json({ error: "not-configured" }, 503);
  if (!(await serviceIdentity(request, env, target, options))) return forbidden();
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Cache-Control": "no-store" } });
  const query = new URL(request.url).searchParams;
  const repo = query.get("repo") ?? "";
  const environment = query.get("environment") ?? "";
  const runId = query.get("run_id") ?? "";
  const runAttempt = query.get("run_attempt") ?? "";
  if (!REPO.test(repo) || !ENVIRONMENTS.includes(environment) || !ID.test(runId) || !ID.test(runAttempt)) {
    return json({ error: "bad-request" }, 400);
  }
  const row = await env.DB.prepare(
    `SELECT id FROM releases WHERE lower(repo) = lower(?) AND environment = ? AND run_id = ? AND run_attempt = ? AND state = 'approved'
     ORDER BY created_at DESC, id DESC LIMIT 1`,
  )
    .bind(repo, environment, Number(runId), Number(runAttempt))
    .first();
  return json({ approved: row !== null, releaseId: row ? String(row.id) : null });
}
