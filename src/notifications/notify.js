import { sendDiscord } from "../discord.js";
import { log } from "../lib/log.js";
import { sendToBrowsers } from "./devices.js";
import { isOn } from "./settings.js";

const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
const NEW_ITEM = { issue: "New issue", feedback: "New feedback", email: "New email", reply: "New reply" };

/**
 * @typedef {import("./devices.js").DevicesEnv} NotifyEnv
 * @typedef {import("../registry.js").Product} Product
 * @typedef {{ kind: import("./settings.js").Kind, title: string, path: string, version?: string }} Notice
 */

/**
 * Records a notification, then sends it to every device and to Discord, unless its kind is turned off. It holds what
 * happened, the product and a page behind Access: never a name, an address or anything somebody wrote. Never throws.
 * @param {NotifyEnv} env
 * @param {Product} product
 * @param {Notice} notice
 * @returns {Promise<void>}
 */
async function notify(env, product, { kind, title, path, version }) {
  const body = version ? `${product.name} ${version}` : product.name;
  try {
    if (!(await isOn(env, kind))) return;
  } catch (error) {
    logFailure(env, product, error);
  }
  const record = async () => {
    const row = await env.DB.prepare(
      "INSERT INTO notifications (at, kind, title, body, path) VALUES (?, ?, ?, ?, ?) RETURNING id",
    )
      .bind(new Date().toISOString(), kind, title, body, path)
      .first();
    await sendToBrowsers(env, { id: Number(row?.id), title, body, path });
  };
  await Promise.all([
    record().catch(error => logFailure(env, product, error)),
    sendDiscord(env, product, `**${title}** · ${body}\nhttps://${env.ADMIN_HOST}${path}`),
  ]);
}

/** @param {NotifyEnv} env @param {Product} product @param {unknown} error */
const logFailure = (env, product, error) =>
  log(env, "error", "notification.failed", {
    product: product.slug,
    errorName: error instanceof Error ? error.name : "unknown",
  });

/**
 * @param {NotifyEnv} env
 * @param {Product} product
 * @param {{ kind: keyof typeof NEW_ITEM, itemId: string }} item
 */
export const notifyNew = (env, product, { kind, itemId }) =>
  notify(env, product, { kind: "messages", title: NEW_ITEM[kind], path: `/items/${itemId}` });

/** @param {NotifyEnv} env @param {Product} product @param {string} releaseId */
export const notifyRelease = (env, product, releaseId) =>
  notify(env, product, { kind: "releases", title: "Release waiting", path: `/releases/${releaseId}` });

/** @param {NotifyEnv} env @param {Product} product @param {string} version */
export const notifyAlphaRejected = (env, product, version) =>
  notify(env, product, {
    kind: "releases",
    title: "Google rejected the Alpha",
    path: `/${product.route}`,
    version,
  });

/** @param {NotifyEnv} env @param {Product} product */
export const notifyDown = (env, product) =>
  notify(env, product, { kind: "health", title: "Something is down", path: `/${product.route}/health` });

/** @param {NotifyEnv} env @param {Product} product */
export const notifyRecovered = (env, product) =>
  notify(env, product, { kind: "health", title: "Healthy again", path: `/${product.route}/health` });

/** @param {NotifyEnv} env @param {Product} product */
export const notifyTester = (env, product) =>
  notify(env, product, { kind: "testers", title: "Tester to add", path: `/${product.route}/testers` });

/** @param {NotifyEnv} env @param {Product} product */
export const notifyTesterLeft = (env, product) =>
  notify(env, product, { kind: "testers", title: "Tester to take off the list", path: `/${product.route}/testers` });

/** @param {NotifyEnv} env @param {Product} product @param {string} version */
export const notifyTestersNotTold = (env, product, version) =>
  notify(env, product, {
    kind: "testers",
    title: "New version email not sent to every tester",
    path: `/${product.route}/testers`,
    version,
  });

/**
 * Deletes notifications older than 30 days.
 * @param {NotifyEnv} env
 * @param {Date} now
 * @returns {Promise<void>}
 */
export async function removeOldNotifications(env, now) {
  await env.DB.prepare("DELETE FROM notifications WHERE at < ?")
    .bind(new Date(now.getTime() - KEEP_DAYS * DAY_MS).toISOString())
    .run();
}
