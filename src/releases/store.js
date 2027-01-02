import { recordAudit } from "../audit.js";
import { newId } from "../lib/ids.js";

/** @typedef {"pending" | "approved" | "rejected" | "expired"} ReleaseState */
/**
 * @typedef {{
 *   id: string, repo: string, product: string, productName: string, environment: string, sha: string,
 *   ref: string | null, runId: number, runAttempt: number | null, promoteTag: string | null, alphaTag: string | null, callbackUrl: string, installationId: number, state: ReleaseState,
 *   note: string | null, createdAt: string, decidedAt: string | null, decidedBy: string | null,
 *   outcome: "live" | "failed" | null, endedAt: string | null, dismissedAt: string | null,
 * }} Release
 */
/** @typedef {{ DB: import("../lib/db.js").Database }} ReleaseEnv */

const COLUMNS = "releases.*, (SELECT name FROM products WHERE products.slug = releases.product) AS product_name";

/** How long an approved release counts as going out while nothing says how it ended. */
export const GOING_OUT_MS = 7 * 86_400_000;

export const GOING_OUT = "state = 'approved' AND outcome IS NULL AND decided_at > ?";

/** A failed release still needs the owner until they dismiss it, or a later one to the same place goes live. */
export const NEEDS_OWNER = `(releases.state = 'pending' OR (releases.outcome = 'failed' AND releases.dismissed_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM releases AS later WHERE later.repo = releases.repo AND later.environment = releases.environment
      AND (later.alpha_tag IS NULL) = (releases.alpha_tag IS NULL)
      AND later.outcome = 'live' AND later.decided_at > releases.decided_at
  )))`;

const goingOutSince = () => new Date(Date.now() - GOING_OUT_MS).toISOString();

/** @param {Record<string, unknown>} row @returns {Release} */
function toRelease(row) {
  return {
    id: String(row.id),
    repo: String(row.repo),
    product: String(row.product),
    productName: String(row.product_name ?? row.product),
    environment: String(row.environment),
    sha: String(row.sha),
    ref: /** @type {string | null} */ (row.ref ?? null),
    runId: Number(row.run_id),
    runAttempt: row.run_attempt === null || row.run_attempt === undefined ? null : Number(row.run_attempt),
    promoteTag: /** @type {string | null} */ (row.promote_tag ?? null),
    alphaTag: /** @type {string | null} */ (row.alpha_tag ?? null),
    callbackUrl: String(row.callback_url),
    installationId: Number(row.installation_id),
    state: /** @type {ReleaseState} */ (row.state),
    note: /** @type {string | null} */ (row.note ?? null),
    createdAt: String(row.created_at),
    decidedAt: /** @type {string | null} */ (row.decided_at ?? null),
    decidedBy: /** @type {string | null} */ (row.decided_by ?? null),
    outcome: /** @type {"live" | "failed" | null} */ (row.outcome ?? null),
    endedAt: /** @type {string | null} */ (row.ended_at ?? null),
    dismissedAt: /** @type {string | null} */ (row.dismissed_at ?? null),
  };
}

/**
 * Stores a pending release. A request for a run that already has one pending is a redelivery or a re-run: the pending
 * release takes the new request's attempt and commit, and an attempt or promote tag GitHub couldn't tell us never erases a known one.
 * @param {ReleaseEnv} env
 * @param {{ repo: string, product: string, environment: string, sha: string, ref: string | null, runId: number, runAttempt: number | null, promoteTag?: string | null, alphaTag?: string | null, callbackUrl: string, installationId: number }} r
 * @returns {Promise<{ id: string, created: boolean }>}
 */
export async function createRelease(env, r) {
  const id = newId();
  const inserted = await env.DB.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, ref, run_id, run_attempt, promote_tag, alpha_tag, callback_url, installation_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
  )
    .bind(
      id,
      r.repo,
      r.product,
      r.environment,
      r.sha,
      r.ref,
      r.runId,
      r.runAttempt ?? null,
      r.promoteTag ?? null,
      r.alphaTag ?? null,
      r.callbackUrl,
      r.installationId,
      new Date().toISOString(),
    )
    .first();
  if (inserted) return { id, created: true };
  const existing = await env.DB.prepare(
    "SELECT id FROM releases WHERE run_id = ? AND environment = ? AND state = 'pending'",
  )
    .bind(r.runId, r.environment)
    .first();
  if (existing) {
    await env.DB.prepare(
      "UPDATE releases SET run_attempt = COALESCE(?, run_attempt), promote_tag = COALESCE(?, promote_tag), alpha_tag = COALESCE(?, alpha_tag), sha = ? WHERE id = ? AND state = 'pending'",
    )
      .bind(r.runAttempt ?? null, r.promoteTag ?? null, r.alphaTag ?? null, r.sha, existing.id)
      .run();
  }
  return { id: String(existing?.id), created: false };
}

/**
 * @param {ReleaseEnv} env
 * @param {{ state?: ReleaseState, product?: string }} [filter]
 * @returns {Promise<Release[]>}
 */
export async function listReleases(env, { state, product } = {}) {
  const where = [state && "state = ?", product && "product = ?"].filter(Boolean);
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM releases ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT 100`,
  )
    .bind(...[state, product].filter(value => value !== undefined))
    .all();
  return results.map(toRelease);
}

/**
 * Every release that needs the owner or is on its way out: waiting, going out, or failed.
 * @param {ReleaseEnv} env
 * @returns {Promise<Release[]>}
 */
export async function listActiveReleases(env) {
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} FROM releases WHERE ${NEEDS_OWNER} OR (${GOING_OUT}) ORDER BY created_at DESC LIMIT 100`,
  )
    .bind(goingOutSince())
    .all();
  return results.map(toRelease);
}

/**
 * Approved releases whose run hasn't been seen to finish.
 * @param {ReleaseEnv} env
 * @returns {Promise<Release[]>}
 */
export async function listGoingOut(env) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} FROM releases WHERE ${GOING_OUT} ORDER BY decided_at`)
    .bind(goingOutSince())
    .all();
  return results.map(toRelease);
}

/**
 * Records how an approved release ended. The first answer stands.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @param {"live" | "failed"} outcome
 * @param {string} endedAt
 * @returns {Promise<void>}
 */
export async function recordOutcome(env, id, outcome, endedAt) {
  await env.DB.prepare(
    "UPDATE releases SET outcome = ?, ended_at = ? WHERE id = ? AND state = 'approved' AND outcome IS NULL",
  )
    .bind(outcome, endedAt, id)
    .run();
}

/**
 * Stops a failed release needing the owner.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function dismissRelease(env, id, actor) {
  const row = await env.DB.prepare(
    "UPDATE releases SET dismissed_at = ? WHERE id = ? AND outcome = 'failed' AND dismissed_at IS NULL RETURNING id",
  )
    .bind(new Date().toISOString(), id)
    .first();
  if (!row) throw new Error("release-not-failed");
  await recordAudit(env, { actor, action: "release.dismissed", targetType: "release", targetId: id });
}

/**
 * @param {ReleaseEnv} env
 * @param {string} id
 * @returns {Promise<Release | null>}
 */
export async function getRelease(env, id) {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM releases WHERE id = ?`).bind(id).first();
  return row ? toRelease(row) : null;
}

/**
 * Records the owner's decision, or GitHub's that the run no longer waits. Only a pending release can be decided.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @param {"approved" | "rejected" | "expired"} decision
 * @param {string} actor
 * @param {string} [note]
 * @returns {Promise<Release>}
 */
export async function decideRelease(env, id, decision, actor, note) {
  const row = await env.DB.prepare(
    `UPDATE releases SET state = ?, note = ?, decided_at = ?, decided_by = ? WHERE id = ? AND state = 'pending' RETURNING id`,
  )
    .bind(decision, note ?? null, new Date().toISOString(), actor, id)
    .first();
  if (!row) throw new Error("release-not-pending");
  await recordAudit(env, { actor, action: `release.${decision}`, targetType: "release", targetId: id });
  return /** @type {Release} */ (await getRelease(env, id));
}

/**
 * Claims a pending release for approval before GitHub is told, so two approvals at once can't both go on.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function claimRelease(env, id, actor) {
  const row = await env.DB.prepare(
    `UPDATE releases SET state = 'approved', decided_at = ?, decided_by = ? WHERE id = ? AND state = 'pending' RETURNING id`,
  )
    .bind(new Date().toISOString(), actor, id)
    .first();
  if (!row) throw new Error("release-not-pending");
}

/**
 * Puts a claimed release back to pending when GitHub couldn't be told.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function unclaimRelease(env, id) {
  await env.DB.prepare(
    `UPDATE releases SET state = 'pending', decided_at = NULL, decided_by = NULL WHERE id = ? AND state = 'approved'`,
  )
    .bind(id)
    .run();
}

/**
 * Marks a claimed release expired, because GitHub no longer waits on its run.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function expireClaimedRelease(env, id) {
  const row = await env.DB.prepare(
    `UPDATE releases SET state = 'expired', decided_at = ?, decided_by = 'github' WHERE id = ? AND state = 'approved' RETURNING id`,
  )
    .bind(new Date().toISOString(), id)
    .first();
  if (row) await recordAudit(env, { actor: "github", action: "release.expired", targetType: "release", targetId: id });
}

/**
 * Records that the owner's approval reached GitHub.
 * @param {ReleaseEnv} env
 * @param {string} id
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function recordApproved(env, id, actor) {
  await recordAudit(env, { actor, action: "release.approved", targetType: "release", targetId: id });
}
