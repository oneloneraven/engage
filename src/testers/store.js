import { recordAudit } from "../audit.js";
import { newId } from "../lib/ids.js";

const ACTOR = "tester";
const DAY_MS = 86_400_000;
const UNCONFIRMED_DAYS = 7;
const EMAILS_PER_DAY = 3;

/** @typedef {{ DB: import("../lib/db.js").Database }} TestersEnv */
/** @typedef {{ id: string, googleEmail: string, contactEmail: string | null, confirmedAt: string }} Tester */

/**
 * The inbox an address delivers to, so that `me+tag@` and Gmail's extra dots count as one.
 * @param {string} address
 */
function inboxOf(address) {
  const [local, domain] = address.toLowerCase().split("@");
  const name = local.split("+")[0];
  return ["gmail.com", "googlemail.com"].includes(domain)
    ? `${name.replaceAll(".", "")}@gmail.com`
    : `${name}@${domain}`;
}

/**
 * Stores a sign-up waiting to be confirmed, unless its inbox has had three confirmation emails in a day. Someone who
 * is already a tester gets the email too: its absence would tell whoever typed the address.
 * @param {TestersEnv} env
 * @param {{ product: string, googleEmail: string, contactEmail: string | null }} signUp
 * @returns {Promise<string | null>} the new sign-up's id, or null when there's nobody to email
 */
export async function addSignUp(env, { product, googleEmail, contactEmail }) {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO testers (id, product, google_email, contact_email, inbox, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE (SELECT COUNT(*) FROM testers WHERE product = ?2 AND inbox = ?5 AND created_at > ?7) < ?8
     RETURNING id`,
  )
    .bind(
      newId(),
      product,
      googleEmail,
      contactEmail,
      inboxOf(contactEmail ?? googleEmail),
      new Date(now).toISOString(),
      new Date(now - DAY_MS).toISOString(),
      EMAILS_PER_DAY,
    )
    .first();
  return row ? String(row.id) : null;
}

/**
 * Confirms a sign-up. Confirming again, or when the address is already a tester's, changes nothing.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} id
 * @returns {Promise<"new" | "already" | null>} null when the sign-up is gone or too old
 */
export async function confirmSignUp(env, product, id) {
  const now = Date.now();
  const signUp = await env.DB.prepare(
    "SELECT id FROM testers WHERE id = ? AND product = ? AND (confirmed_at IS NOT NULL OR created_at > ?)",
  )
    .bind(id, product, unconfirmedCutoff(now))
    .first();
  if (!signUp) return null;
  const confirmed = await env.DB.prepare(
    "UPDATE OR IGNORE testers SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL RETURNING id",
  )
    .bind(new Date(now).toISOString(), id)
    .first();
  if (!confirmed) return "already";
  await recordAudit(env, { actor: ACTOR, action: "tester.confirmed", targetType: "tester", targetId: id });
  return "new";
}

/**
 * Deletes a sign-up because whoever got its emails chose to leave, with every other one for the same Google account sent
 * to the same inbox. When that inbox is the Google account's own, the confirmed sign-up goes too, wherever it was sent.
 * Unconfirmed ones sent elsewhere stay until they expire, or leaving would reset that inbox's email limit.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} id
 * @returns {Promise<boolean>} whether they're certainly off the list. False says nothing about anyone else's sign-up.
 */
export async function removeTester(env, product, id) {
  const signUp = await env.DB.prepare("SELECT google_email, inbox FROM testers WHERE id = ? AND product = ?")
    .bind(id, product)
    .first();
  if (!signUp) return false;
  const ownsAccount = signUp.inbox === inboxOf(String(signUp.google_email));
  const { results: deleted } = await env.DB.prepare(
    "DELETE FROM testers WHERE product = ? AND google_email = ? AND (inbox = ? OR (? AND confirmed_at IS NOT NULL)) RETURNING confirmed_at",
  )
    .bind(product, signUp.google_email, signUp.inbox, ownsAccount ? 1 : 0)
    .all();
  await recordAudit(env, { actor: ACTOR, action: "tester.left", targetType: "tester", targetId: id });
  return ownsAccount || deleted.some(row => row.confirmed_at);
}

/**
 * A product's testers, and how many more addresses have signed up without confirming.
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
  const addresses = new Set(results.map(row => String(row.google_email).toLowerCase()));
  return {
    testers: confirmed.map(row => ({
      id: String(row.id),
      googleEmail: String(row.google_email),
      contactEmail: /** @type {string | null} */ (row.contact_email),
      confirmedAt: String(row.confirmed_at),
    })),
    unconfirmed: addresses.size - confirmed.length,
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
