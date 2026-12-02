const DAY_MS = 86_400_000;
const DATASET = /^[a-z][a-z0-9_]{0,63}$/;

/** @typedef {{ CLOUDFLARE_ACCOUNT_ID?: string, CLOUDFLARE_ANALYTICS_TOKEN?: string }} AnalyticsEngineEnv */

/** @param {AnalyticsEngineEnv} env */
export const ready = env => Boolean(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_ANALYTICS_TOKEN);

/** Analytics Engine keeps about three months, so missing days can be filled in. */
export const canLookBack = true;

/** @param {Date} date */
const sqlTime = date => date.toISOString().slice(0, 19).replace("T", " ");

/**
 * The events a product's Worker wrote to an Analytics Engine dataset on one UTC day, adjusted for sampling.
 * @param {AnalyticsEngineEnv} env
 * @param {{ dataset?: unknown }} config
 * @param {string} day YYYY-MM-DD
 * @returns {Promise<number>}
 */
export async function read(env, config, day) {
  if (typeof config.dataset !== "string" || !DATASET.test(config.dataset)) throw new Error("bad-config");
  const from = new Date(`${day}T00:00:00.000Z`);
  const to = new Date(from.getTime() + DAY_MS);
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}`, "Content-Type": "text/plain" },
      body: `SELECT SUM(_sample_interval) AS events FROM ${config.dataset} WHERE timestamp >= toDateTime('${sqlTime(from)}') AND timestamp < toDateTime('${sqlTime(to)}') FORMAT JSON`,
    },
  );
  if (!response.ok) throw new Error(`cloudflare-${response.status}`);
  const body = /** @type {{ data?: { events?: unknown }[] }} */ (await response.json());
  if (!Array.isArray(body.data)) throw new Error("cloudflare-shape");
  const events = body.data[0]?.events ?? 0;
  const value = typeof events === "string" && /^\d+$/.test(events) ? Number(events) : events;
  if (typeof value !== "number") throw new Error("cloudflare-shape");
  return value;
}
