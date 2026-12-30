import { recordAudit } from "../audit.js";

export const KINDS = /** @type {const} */ (["releases", "health", "messages", "testers"]);

/**
 * @typedef {(typeof KINDS)[number]} Kind
 * @typedef {{ DB: import("../lib/db.js").Database }} SettingsEnv
 */

/**
 * Which kinds of notification are turned on.
 * @param {SettingsEnv} env
 * @returns {Promise<Record<Kind, boolean>>}
 */
export async function readSettings(env) {
  const { results } = await env.DB.prepare("SELECT kind FROM notification_settings WHERE enabled = 0").all();
  const off = results.map(row => row.kind);
  return /** @type {Record<Kind, boolean>} */ (Object.fromEntries(KINDS.map(kind => [kind, !off.includes(kind)])));
}

/** @param {SettingsEnv} env @param {Kind} kind */
export const isOn = async (env, kind) => (await readSettings(env))[kind];

/**
 * @param {SettingsEnv} env
 * @param {Kind} kind
 * @param {boolean} on
 * @param {string} actor
 */
export async function changeSetting(env, kind, on, actor) {
  await env.DB.prepare(
    "INSERT INTO notification_settings (kind, enabled) VALUES (?, ?) ON CONFLICT DO UPDATE SET enabled = excluded.enabled",
  )
    .bind(kind, on ? 1 : 0)
    .run();
  await recordAudit(env, {
    actor,
    action: on ? "notifications.turned-on" : "notifications.turned-off",
    targetType: "notification-setting",
    targetId: kind,
  });
}
