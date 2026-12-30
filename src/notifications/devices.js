import { recordAudit } from "../audit.js";
import { newId } from "../lib/ids.js";
import { log } from "../lib/log.js";
import { connections, hashOf, newKey } from "./phones.js";
import { areBrowserKeys, isPushAddress, publicKeyOf, sendPush } from "./web-push.js";

const ENDED = "system:push";

/**
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   ADMIN_HOST?: string,
 *   APP_ENV?: string,
 *   RELEASE_VERSION?: string,
 *   WEB_PUSH_KEY?: string,
 *   PHONES?: import("./phones.js").PhonesEnv["PHONES"],
 * }} DevicesEnv
 * @typedef {{ id: string, type: "browser" | "phone", name: string, addedAt: string, reachedAt: string | null }} Device
 * @typedef {{ id: number, title: string, body: string, path: string }} Message
 */

/**
 * What a browser needs to register, or null when Engage has no push key.
 * @param {DevicesEnv} env
 */
export const pushKey = env => (env.WEB_PUSH_KEY ? publicKeyOf(env.WEB_PUSH_KEY) : null);

/** @param {Record<string, unknown>} row */
const isPhone = row => row.type === "phone";

/**
 * Asks for something the caller can do without when the phones' connections can't be reached.
 * @template T
 * @param {DevicesEnv} env
 * @param {(phones: import("./phones.js").Connections) => Promise<T>} ask
 * @param {T} otherwise
 */
async function reaching(env, ask, otherwise) {
  try {
    return await ask(connections(env));
  } catch (error) {
    log(env, "warn", "phones.unreachable", { errorName: error instanceof Error ? error.name : "unknown" });
    return otherwise;
  }
}

/**
 * @param {DevicesEnv} env
 * @returns {Promise<Device[]>}
 */
export async function listDevices(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, type, name, added_at, reached_at FROM devices ORDER BY added_at, id",
  ).all();
  const seen = results.some(isPhone) ? await reaching(env, phones => phones.seen(), {}) : {};
  return results.map(row => ({
    id: String(row.id),
    type: /** @type {Device["type"]} */ (row.type),
    name: String(row.name),
    addedAt: String(row.added_at),
    reachedAt: seen[String(row.id)] ?? /** @type {string | null} */ (row.reached_at),
  }));
}

/**
 * Registers a browser. One that's already registered keeps its id and takes the new keys.
 * @param {DevicesEnv} env
 * @param {{ name: string, endpoint: string, p256dh: string, auth: string }} browser
 * @param {string} actor
 * @returns {Promise<string>} the device's id
 */
export async function addBrowser(env, { name, endpoint, p256dh, auth }, actor) {
  if (!isPushAddress(endpoint) || !(await areBrowserKeys({ p256dh, auth }))) throw new Error("browser-not-supported");
  const id = newId();
  const row = await env.DB.prepare(
    `INSERT INTO devices (id, type, name, added_at, endpoint, p256dh, auth) VALUES (?, 'browser', ?, ?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth RETURNING id`,
  )
    .bind(id, name, new Date().toISOString(), endpoint, p256dh, auth)
    .first();
  const saved = String(row?.id);
  if (saved === id) await recordAudit(env, { actor, action: "device.added", targetType: "device", targetId: id });
  return saved;
}

/**
 * Registers a phone. Its key is returned this once, and only its hash is kept.
 * @param {DevicesEnv} env
 * @param {{ name: string }} phone
 * @param {string} actor
 * @returns {Promise<{ id: string, key: string, after: number }>} `after` is the newest notification it needn't be sent
 */
export async function addPhone(env, { name }, actor) {
  const id = newId();
  const key = newKey();
  await env.DB.prepare("INSERT INTO devices (id, type, name, added_at, key_hash) VALUES (?, 'phone', ?, ?, ?)")
    .bind(id, name, new Date().toISOString(), await hashOf(key))
    .run();
  await recordAudit(env, { actor, action: "device.added", targetType: "device", targetId: id });
  const newest = await env.DB.prepare("SELECT MAX(id) AS id FROM notifications").first();
  return { id, key, after: Number(newest?.id ?? 0) };
}

/**
 * @param {DevicesEnv} env
 * @param {string} id
 * @param {string} actor
 * @returns {Promise<boolean>} whether there was one to remove
 */
export async function removeDevice(env, id, actor) {
  const removed = await env.DB.prepare("DELETE FROM devices WHERE id = ? RETURNING type").bind(id).first();
  if (!removed) return false;
  await recordAudit(env, { actor, action: "device.removed", targetType: "device", targetId: id });
  if (isPhone(removed)) await reaching(env, phones => phones.drop(id), undefined);
  return true;
}

/**
 * Sends to one browser, and forgets it when its registration has ended. Never throws.
 * @param {DevicesEnv} env
 * @param {Record<string, unknown>} row
 * @param {Message} message
 * @returns {Promise<import("./web-push.js").Outcome>}
 */
async function sendToBrowser(env, row, message) {
  const id = String(row.id);
  try {
    const subscription = { endpoint: String(row.endpoint), p256dh: String(row.p256dh), auth: String(row.auth) };
    const { outcome, status } = await sendPush(subscription, JSON.stringify(message), {
      key: String(env.WEB_PUSH_KEY),
      subject: `https://${env.ADMIN_HOST}`,
    });
    if (outcome === "sent")
      await env.DB.prepare("UPDATE devices SET reached_at = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
    else log(env, "warn", `push.${outcome}`, { status });
    if (outcome === "gone") await removeDevice(env, id, ENDED);
    return outcome;
  } catch (error) {
    log(env, "warn", "push.failed", { errorName: error instanceof Error ? error.name : "unknown" });
    return "failed";
  }
}

/**
 * @param {DevicesEnv} env
 * @param {Message} message
 * @returns {Promise<void>}
 */
export async function sendToDevices(env, message) {
  await Promise.all([sendToBrowsers(env, message), sendToPhones(env)]);
}

/**
 * Sends every phone what it's still waiting for. Also run on a timer, in case the connections couldn't be reached.
 * @param {DevicesEnv} env
 */
export async function sendToPhones(env) {
  const phone = await env.DB.prepare("SELECT id FROM devices WHERE type = 'phone' LIMIT 1").first();
  if (phone) await connections(env).send();
}

/** @param {DevicesEnv} env @param {Message} message */
async function sendToBrowsers(env, message) {
  const { results } = await env.DB.prepare("SELECT * FROM devices WHERE type = 'browser'").all();
  if (results.length === 0) return;
  if (!env.WEB_PUSH_KEY) {
    log(env, "warn", "push.not-configured");
    return;
  }
  await Promise.all(results.map(row => sendToBrowser(env, row, message)));
}

/**
 * Sends a test to one device, without recording it.
 * @param {DevicesEnv} env
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function testDevice(env, id) {
  const row = await env.DB.prepare("SELECT * FROM devices WHERE id = ?").bind(id).first();
  if (!row) throw new Error("not-found");
  const message = { id: 0, title: "Test from Engage", body: "Notifications work here.", path: "/notifications" };
  if (isPhone(row)) {
    if (!(await connections(env).sendTo(id, message))) throw new Error("phone-not-connected");
    return;
  }
  if (!env.WEB_PUSH_KEY) throw new Error("push-not-configured");
  const outcome = await sendToBrowser(env, row, message);
  if (outcome === "gone") throw new Error("device-gone");
  if (outcome === "failed") throw new Error("device-unreachable");
}
