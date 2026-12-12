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
 * @param {AnalyticsEngineEnv} env
 * @param {string} sql
 * @returns {Promise<Record<string, unknown>[]>}
 */
async function query(env, sql) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}`, "Content-Type": "text/plain" },
      body: sql,
    },
  );
  if (!response.ok) throw new Error(`cloudflare-${response.status}`);
  const body = /** @type {{ data?: unknown }} */ (await response.json());
  if (!Array.isArray(body.data)) throw new Error("cloudflare-shape");
  return body.data;
}

/** @param {unknown} value */
const countOf = value => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value);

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
  const data = await query(
    env,
    `SELECT SUM(_sample_interval) AS events FROM ${config.dataset} WHERE timestamp >= toDateTime('${sqlTime(from)}') AND timestamp < toDateTime('${sqlTime(to)}') FORMAT JSON`,
  );
  const value = countOf(data[0]?.events ?? 0);
  if (typeof value !== "number") throw new Error("cloudflare-shape");
  return value;
}

const BREAKDOWN_ROWS = 25;

/**
 * The events between two times, grouped by each blob the product's config names, largest first.
 * @param {AnalyticsEngineEnv} env
 * @param {{ dataset?: unknown, breakdowns?: unknown }} config
 * @param {Date} from
 * @param {Date} to
 * @returns {Promise<{ label: string, rows: { key: string, value: number }[] }[]>}
 */
export async function breakdown(env, config, from, to) {
  if (typeof config.dataset !== "string" || !DATASET.test(config.dataset)) throw new Error("bad-config");
  const dataset = config.dataset;
  const dimensions = Array.isArray(config.breakdowns)
    ? config.breakdowns.filter(
        d => Number.isInteger(d?.blob) && d.blob >= 1 && d.blob <= 20 && typeof d.label === "string",
      )
    : [];
  return Promise.all(
    dimensions.map(async ({ blob, label }) => {
      const data = await query(
        env,
        `SELECT blob${blob} AS key, SUM(_sample_interval) AS events FROM ${dataset} WHERE timestamp >= toDateTime('${sqlTime(from)}') AND timestamp < toDateTime('${sqlTime(to)}') GROUP BY key ORDER BY events DESC LIMIT ${BREAKDOWN_ROWS} FORMAT JSON`,
      );
      const rows = data.map(row => ({ key: String(row.key ?? ""), value: countOf(row.events) }));
      if (rows.some(row => typeof row.value !== "number")) throw new Error("cloudflare-shape");
      return { label: String(label), rows: /** @type {{ key: string, value: number }[]} */ (rows) };
    }),
  );
}
