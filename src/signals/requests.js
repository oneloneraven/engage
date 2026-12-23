import { log } from "../lib/log.js";

const DAY_MS = 86_400_000;
const HISTORY_DAYS = 90;
const DATASET = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * @typedef {{ DB: import("../lib/db.js").Database, APP_ENV?: string, RELEASE_VERSION?: string }
 *   & import("./sources/analytics-engine.js").AnalyticsEngineEnv} RequestsEnv
 * @typedef {{ dataset: string, name: string }} RequestSource
 */

/**
 * The request datasets a product's health config names, each with a name to show.
 * @param {unknown} raw health_sources JSON
 * @returns {RequestSource[]}
 */
export function requestSourcesOf(raw) {
  try {
    const list = JSON.parse(String(raw))?.requests;
    if (!Array.isArray(list)) return [];
    return list
      .filter(s => typeof s?.dataset === "string" && DATASET.test(s.dataset) && typeof s.name === "string")
      .map(s => ({ dataset: s.dataset, name: s.name }));
  } catch {
    return [];
  }
}

/** @param {Date} date */
const sqlTime = date => date.toISOString().slice(0, 19).replace("T", " ");

/** @param {unknown} value */
const countOf = value => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value);

/**
 * Production requests per UTC day over the last 90 days, health checks excluded, as Bootstrap's shared metrics
 * module documents the query. A dataset that records who called (blob5) also gives its signed-in users' share, which
 * is null on a day when none of its data points say: either nobody signed in, or the dataset didn't record it yet.
 * @param {RequestsEnv} env
 * @param {string} dataset
 * @param {Date} now
 */
async function dailyRequests(env, dataset, now) {
  const to = new Date(Date.parse(now.toISOString().slice(0, 10)));
  const from = new Date(to.getTime() - HISTORY_DAYS * DAY_MS);
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}`, "Content-Type": "text/plain" },
      body: `SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS requests, sumIf(_sample_interval, double1 >= 500) AS errors, quantileExactWeighted(0.95)(double2, _sample_interval) AS p95, sumIf(_sample_interval, blob5 != '') AS known, sumIf(_sample_interval, blob5 = 'user') AS userRequests, sumIf(_sample_interval, blob5 = 'user' AND double1 >= 500) AS userErrors, quantileExactWeighted(0.95)(double2, if(blob5 = 'user', _sample_interval, 0)) AS userP95 FROM ${dataset} WHERE index1 = 'production' AND blob1 NOT IN ('/api/health', '/-/api/health', '/-/api/health/ready') AND timestamp >= toDateTime('${sqlTime(from)}') AND timestamp < toDateTime('${sqlTime(to)}') GROUP BY day ORDER BY day FORMAT JSON`,
    },
  );
  if (!response.ok) throw new Error(`cloudflare-${response.status}`);
  const body = /** @type {{ data?: Record<string, unknown>[] }} */ (await response.json());
  if (!Array.isArray(body.data)) throw new Error("cloudflare-shape");
  return body.data.map(row => {
    const day = String(row.day ?? "").slice(0, 10);
    const requests = countOf(row.requests);
    const errors = countOf(row.errors);
    const p95 = row.p95;
    const known = countOf(row.known);
    const userRequests = countOf(row.userRequests);
    const userErrors = countOf(row.userErrors);
    const userP95 = row.userP95;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isSafeInteger(requests) ||
      !Number.isSafeInteger(errors) ||
      (p95 !== null && typeof p95 !== "number") ||
      !Number.isSafeInteger(known) ||
      !Number.isSafeInteger(userRequests) ||
      !Number.isSafeInteger(userErrors) ||
      (userP95 !== null && typeof userP95 !== "number")
    )
      throw new Error("cloudflare-shape");
    return {
      day,
      requests: /** @type {number} */ (requests),
      errors: /** @type {number} */ (errors),
      p95: /** @type {number | null} */ (p95),
      userRequests: known ? /** @type {number} */ (userRequests) : null,
      userErrors: known ? /** @type {number} */ (userErrors) : null,
      userP95: userRequests ? /** @type {number | null} */ (userP95) : null,
    };
  });
}

/**
 * Stores each product Worker's requests, server errors and p95, and its signed-in users' share of them, for every day
 * of the last 90 that Analytics Engine holds, so a missed run is filled in by the next. From the first day a dataset
 * says who called, a day that doesn't had nobody signed in, so it's zero. One dataset failing never stops the others.
 * @param {RequestsEnv} env
 * @param {Date} now
 */
export async function snapshotRequests(env, now) {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_ANALYTICS_TOKEN) {
    log(env, "warn", "requests.not-configured", {});
    return;
  }
  const products = await env.DB.prepare("SELECT slug, health_sources FROM products ORDER BY slug").all();
  const upsert = env.DB.prepare(
    `INSERT INTO request_snapshots (product, dataset, day, requests, server_errors, p95_ms, user_requests, user_errors, user_p95_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (product, dataset, day) DO UPDATE SET requests = excluded.requests,
       server_errors = excluded.server_errors, p95_ms = excluded.p95_ms, user_requests = excluded.user_requests,
       user_errors = excluded.user_errors, user_p95_ms = excluded.user_p95_ms`,
  );
  const firstKnown = env.DB.prepare(
    "SELECT MIN(day) AS day FROM request_snapshots WHERE product = ? AND dataset = ? AND user_requests IS NOT NULL",
  );
  for (const row of products.results) {
    const product = String(row.slug);
    for (const { dataset } of requestSourcesOf(row.health_sources)) {
      try {
        const days = await dailyRequests(env, dataset, now);
        if (!days.length) continue;
        const stored = await firstKnown.bind(product, dataset).first();
        const since = [stored?.day, days.find(d => d.userRequests !== null)?.day].filter(Boolean).sort()[0];
        await env.DB.batch(
          days.map(d => {
            const nobody = since !== undefined && d.day >= String(since) ? 0 : null;
            return upsert.bind(
              product,
              dataset,
              d.day,
              d.requests,
              d.errors,
              d.p95,
              d.userRequests ?? nobody,
              d.userErrors ?? nobody,
              d.userP95,
            );
          }),
        );
      } catch (error) {
        log(env, "warn", "requests.failed", {
          product,
          errorName: error instanceof Error && /^[a-z0-9-]{1,40}$/.test(error.message) ? error.message : "Error",
        });
      }
    }
  }
}
