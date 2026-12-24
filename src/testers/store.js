import { recordAudit } from "../audit.js";
import { newId } from "../lib/ids.js";

const ACTOR = "tester";
const DAY_MS = 86_400_000;
const UNCONFIRMED_DAYS = 7;
const EMAILS_PER_DAY = 3;

/** @typedef {{ DB: import("../lib/db.js").Database }} TestersEnv */
/** @typedef {{ id: string, googleEmail: string, contactEmail: string | null, confirmedAt: string }} Tester */

/**
 * Stores a sign-up waiting to be confirmed. Nothing is stored for an address that is already a tester, or once its
 * recipient has had three confirmation emails in a day.
 * @param {TestersEnv} env
 * @param {{ product: string, googleEmail: string, contactEmail: string | null }} signUp
 * @returns {Promise<string | null>} the new sign-up's id, or null when there's nobody to email
 */
export async function addSignUp(env, { product, googleEmail, contactEmail }) {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO testers (id, product, google_email, contact_email, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM testers WHERE product = ?2 AND google_email = ?3 AND confirmed_at IS NOT NULL)
       AND (SELECT COUNT(*) FROM testers WHERE product = ?2 AND created_at > ?6
            AND COALESCE(contact_email, google_email) = ?7 COLLATE NOCASE) < ?8
     RETURNING id`,
  )
    .bind(
      newId(),
      product,
      googleEmail,
      contactEmail,
      new Date(now).toISOString(),
      new Date(now - DAY_MS).toISOString(),
      contactEmail ?? googleEmail,
      EMAILS_PER_DAY,
    )
    .first();
  return row ? String(row.id) : null;
}

/**
 * Confirms a sign-up and drops any others for the same address. Confirming again changes nothing.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} id
 * @returns {Promise<"new" | "already" | null>} null when the sign-up is gone or too old
 */
export async function confirmSignUp(env, product, id) {
  const now = Date.now();
  const signUp = await env.DB.prepare(
    "SELECT google_email, confirmed_at FROM testers WHERE id = ? AND product = ? AND (confirmed_at IS NOT NULL OR created_at > ?)",
  )
    .bind(id, product, unconfirmedCutoff(now))
    .first();
  if (!signUp) return null;
  if (signUp.confirmed_at) return "already";
  // Ignored when another sign-up for the address was confirmed first.
  const confirmed = await env.DB.prepare(
    "UPDATE OR IGNORE testers SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL RETURNING id",
  )
    .bind(new Date(now).toISOString(), id)
    .first();
  await env.DB.prepare("DELETE FROM testers WHERE product = ? AND google_email = ? AND confirmed_at IS NULL")
    .bind(product, signUp.google_email)
    .run();
  if (!confirmed) return "already";
  await recordAudit(env, { actor: ACTOR, action: "tester.confirmed", targetType: "tester", targetId: id });
  return "new";
}

/**
 * Deletes everything about one tester, because they chose to leave.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function removeTester(env, product, id) {
  const row = await env.DB.prepare("DELETE FROM testers WHERE id = ? AND product = ? RETURNING id")
    .bind(id, product)
    .first();
  if (row) await recordAudit(env, { actor: ACTOR, action: "tester.left", targetType: "tester", targetId: id });
}

/**
 * @param {TestersEnv} env
 * @param {string} product
 * @returns {Promise<{ testers: Tester[], unconfirmed: number }>}
 */
export async function listTesters(env, product) {
  const { results } = await env.DB.prepare(
    "SELECT id, google_email, contact_email, confirmed_at FROM testers WHERE product = ? ORDER BY confirmed_at, id",
  )
    .bind(product)
    .all();
  const confirmed = results.filter(row => row.confirmed_at);
  return {
    testers: confirmed.map(row => ({
      id: String(row.id),
      googleEmail: String(row.google_email),
      contactEmail: /** @type {string | null} */ (row.contact_email),
      confirmedAt: String(row.confirmed_at),
    })),
    unconfirmed: results.length - confirmed.length,
  };
}

/**
 * Deletes every tester and sign-up of a product, for when its test ends.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function removeAllTesters(env, product, actor) {
  await env.DB.prepare("DELETE FROM testers WHERE product = ?").bind(product).run();
  await recordAudit(env, { actor, action: "testers.deleted", targetType: "product", targetId: product });
}

/** @param {number} nowMs */
const unconfirmedCutoff = nowMs => new Date(nowMs - UNCONFIRMED_DAYS * DAY_MS).toISOString();

/**
 * Deletes sign-ups nobody confirmed within a week.
 * @param {TestersEnv} env
 * @param {Date} now
 * @returns {Promise<void>}
 */
export async function removeUnconfirmed(env, now) {
  await env.DB.prepare("DELETE FROM testers WHERE confirmed_at IS NULL AND created_at <= ?")
    .bind(unconfirmedCutoff(now.getTime()))
    .run();
}
