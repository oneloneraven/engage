import { recordAudit } from "../audit.js";
import { newId } from "../lib/ids.js";

const ACTOR = "tester";
const DAY_MS = 86_400_000;
const UNCONFIRMED_DAYS = 7;
const EMAILS_PER_DAY = 3;

/** @typedef {{ DB: import("../lib/db.js").Database }} TestersEnv */
/** @typedef {{ id: string, googleEmail: string, contactEmail: string | null, confirmedAt: string, addedAt: string | null }} Tester */
/** @typedef {{ toAdd: Tester[], toTakeOff: { id: string, googleEmail: string }[], testers: Tester[], unconfirmed: number }} TesterLists */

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
    "SELECT google_email FROM testers WHERE id = ? AND product = ? AND left_at IS NULL AND (confirmed_at IS NOT NULL OR created_at > ?)",
  )
    .bind(id, product, unconfirmedCutoff(now))
    .first();
  if (!signUp) return null;
  // Someone coming back before the owner took them off is still on the store's list, so the new sign-up says so.
  const returning = await env.DB.prepare(
    "DELETE FROM testers WHERE product = ? AND google_email = ? AND left_at IS NOT NULL RETURNING added_at",
  )
    .bind(product, signUp.google_email)
    .first();
  const confirmed = await env.DB.prepare(
    "UPDATE OR IGNORE testers SET confirmed_at = ?, added_at = ? WHERE id = ? AND confirmed_at IS NULL RETURNING id",
  )
    .bind(new Date(now).toISOString(), returning?.added_at ?? null, id)
    .first();
  if (!confirmed) return "already";
  await recordAudit(env, { actor: ACTOR, action: "tester.confirmed", targetType: "tester", targetId: id });
  return "new";
}

/**
 * Deletes a sign-up because whoever got its emails chose to leave, with every other one for the same Google account sent
 * to the same inbox. When that inbox is the Google account's own, the confirmed sign-up goes too, wherever it was sent.
 * Unconfirmed ones sent elsewhere stay until they expire, or leaving would reset that inbox's email limit.
 * Of a tester already added to the store's list, only the Google address stays, until the owner has taken it off.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} id
 * @returns {Promise<{ left: boolean, toTakeOff: boolean }>} `left` is whether they're certainly off our list: false says nothing about anyone else's sign-up. `toTakeOff` is whether the owner now has an address to take off the store's list.
 */
export async function removeTester(env, product, id) {
  const signUp = await env.DB.prepare("SELECT google_email, inbox, left_at FROM testers WHERE id = ? AND product = ?")
    .bind(id, product)
    .first();
  if (!signUp) return { left: false, toTakeOff: false };
  if (signUp.left_at) return { left: true, toTakeOff: false };
  const ownsAccount = signUp.inbox === inboxOf(String(signUp.google_email));
  const theirs =
    "product = ? AND google_email = ? AND left_at IS NULL AND (inbox = ? OR (? AND confirmed_at IS NOT NULL))";
  const whose = [product, signUp.google_email, signUp.inbox, ownsAccount ? 1 : 0];
  const { results: kept } = await env.DB.prepare(
    `UPDATE testers SET contact_email = NULL, inbox = '', left_at = ? WHERE ${theirs} AND added_at IS NOT NULL RETURNING id`,
  )
    .bind(new Date().toISOString(), ...whose)
    .all();
  const { results: deleted } = await env.DB.prepare(`DELETE FROM testers WHERE ${theirs} RETURNING confirmed_at`)
    .bind(...whose)
    .all();
  await recordAudit(env, { actor: ACTOR, action: "tester.left", targetType: "tester", targetId: id });
  const toTakeOff = kept.length > 0;
  return { left: ownsAccount || toTakeOff || deleted.some(row => row.confirmed_at), toTakeOff };
}

/** @param {Record<string, unknown>} row @returns {Tester} */
const toTester = row => ({
  id: String(row.id),
  googleEmail: String(row.google_email),
  contactEmail: /** @type {string | null} */ (row.contact_email),
  confirmedAt: String(row.confirmed_at),
  addedAt: /** @type {string | null} */ (row.added_at),
});

/**
 * A product's testers by what the owner has to do about them, and how many more addresses haven't confirmed.
 * @param {TestersEnv} env
 * @param {string} product
 * @returns {Promise<TesterLists>}
 */
export async function listTesters(env, product) {
  const { results } = await env.DB.prepare(
    `SELECT id, google_email, contact_email, confirmed_at, added_at, invited_at, left_at FROM testers
     WHERE product = ? ORDER BY confirmed_at, id`,
  )
    .bind(product)
    .all();
  const current = results.filter(row => !row.left_at);
  const confirmed = current.filter(row => row.confirmed_at);
  const addresses = new Set(current.map(row => String(row.google_email).toLowerCase()));
  return {
    toAdd: confirmed.filter(row => !row.invited_at).map(toTester),
    toTakeOff: results
      .filter(row => row.left_at)
      .map(({ id, google_email }) => ({ id: String(id), googleEmail: String(google_email) })),
    testers: confirmed.filter(row => row.invited_at).map(toTester),
    unconfirmed: addresses.size - confirmed.length,
  };
}

/**
 * Records that the owner added these testers to the store's list, and that they're being invited. Anyone who left or was
 * already invited is skipped.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string[]} ids
 * @returns {Promise<Tester[]>} the testers to invite
 */
export async function markAdded(env, product, ids) {
  const { results } = await env.DB.prepare(
    `UPDATE testers SET added_at = COALESCE(added_at, ?1), invited_at = ?1 WHERE product = ?2 AND id IN (SELECT value FROM json_each(?3))
     AND confirmed_at IS NOT NULL AND invited_at IS NULL AND left_at IS NULL RETURNING *`,
  )
    .bind(new Date().toISOString(), product, JSON.stringify(ids))
    .all();
  return results.map(toTester);
}

/**
 * Puts a tester back among those to invite, because their email couldn't be sent. They're still on the store's list.
 * @param {TestersEnv} env
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function unmarkInvited(env, id) {
  await env.DB.prepare("UPDATE testers SET invited_at = NULL WHERE id = ?").bind(id).run();
}

/**
 * The testers to email about a version: those invited before it went live who haven't been told. Anyone invited later
 * installs it to begin with.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string} version
 * @param {string} liveAt
 * @returns {Promise<Tester[]>}
 */
export async function testersToTell(env, product, version, liveAt) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM testers WHERE product = ? AND left_at IS NULL AND invited_at < ? AND told_version IS NOT ?
     ORDER BY confirmed_at, id`,
  )
    .bind(product, liveAt, version)
    .all();
  return results.map(toTester);
}

/**
 * Records that a tester is being told about a version, before the email goes, so nothing can send it twice.
 * @param {TestersEnv} env
 * @param {string} id
 * @param {string} version
 * @returns {Promise<boolean>} false when they've left or been told already
 */
export async function claimToTell(env, id, version) {
  const row = await env.DB.prepare(
    "UPDATE testers SET told_version = ?1 WHERE id = ?2 AND left_at IS NULL AND told_version IS NOT ?1 RETURNING id",
  )
    .bind(version, id)
    .first();
  return row !== null;
}

/**
 * Lets a tester be told again, because their email couldn't be sent.
 * @param {TestersEnv} env
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function unclaimToTell(env, id) {
  await env.DB.prepare("UPDATE testers SET told_version = NULL WHERE id = ?").bind(id).run();
}

/**
 * Deletes people who left, once the owner has taken them off the store's list.
 * @param {TestersEnv} env
 * @param {string} product
 * @param {string[]} ids
 * @param {string} actor
 * @returns {Promise<void>}
 */
export async function markTakenOff(env, product, ids, actor) {
  const { results } = await env.DB.prepare(
    `DELETE FROM testers WHERE product = ? AND left_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))
     RETURNING id`,
  )
    .bind(product, JSON.stringify(ids))
    .all();
  for (const { id } of results) {
    await recordAudit(env, { actor, action: "tester.taken-off", targetType: "tester", targetId: String(id) });
  }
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
