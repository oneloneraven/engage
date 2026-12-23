import { log } from "../lib/log.js";

const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";
const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
const PAGE = 10_000;
/** The scope of the whole account's rows, which no product's slug can be. */
const ACCOUNT = "*";
const QUERY = `query PlanUsage($accountTag: string!, $from: Time!, $to: Time!, $fromDay: Date!, $storageDay: Date!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      workers: workersInvocationsAdaptive(limit: ${PAGE}, filter: { datetime_geq: $from, datetime_lt: $to }) {
        sum { requests cpuTimeUs }
        dimensions { scriptName }
      }
      databases: d1AnalyticsAdaptiveGroups(limit: ${PAGE}, filter: { date_geq: $fromDay }) {
        sum { rowsRead rowsWritten }
        dimensions { databaseId }
      }
      storage: d1StorageAdaptiveGroups(limit: ${PAGE}, filter: { date_geq: $storageDay }) {
        max { databaseSizeBytes }
        dimensions { databaseId }
      }
    }
  }
}`;

/**
 * What Workers Paid includes each month, across the account.
 * https://developers.cloudflare.com/workers/platform/pricing/
 */
export const INCLUDED = {
  requests: 10_000_000,
  "cpu-ms": 30_000_000,
  "rows-read": 25_000_000_000,
  "rows-written": 50_000_000,
  "storage-bytes": 5_000_000_000,
};

/**
 * @typedef {keyof typeof INCLUDED} PlanMetric
 * @typedef {{ metric: PlanMetric, product: number, account: number, included: number }} PlanRow
 * @typedef {{ readAt: string, rows: PlanRow[] }} PlanUsage
 * @typedef {{ workers: string[], databases: string[] }} CloudflareSources
 * @typedef {{ DB: import("../lib/db.js").Database, APP_ENV?: string, RELEASE_VERSION?: string, CLOUDFLARE_ACCOUNT_ID?: string, CLOUDFLARE_ANALYTICS_TOKEN?: string }} PlanUsageEnv
 */

/**
 * The Workers and databases a product's health config names, or null when it names none.
 * @param {unknown} raw health_sources JSON
 * @returns {CloudflareSources | null}
 */
export function cloudflareSourcesOf(raw) {
  /** @param {unknown} list */
  const strings = list => (Array.isArray(list) ? list.filter(item => typeof item === "string") : []);
  try {
    const config = JSON.parse(String(raw))?.cloudflare;
    const sources = { workers: strings(config?.workers), databases: strings(config?.databases) };
    return sources.workers.length || sources.databases.length ? sources : null;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} groups
 * @returns {any[]}
 */
function complete(groups) {
  if (!Array.isArray(groups)) throw new Error("cloudflare-shape");
  if (groups.length >= PAGE) throw new Error("cloudflare-truncated");
  return groups;
}

/**
 * @param {any[]} groups
 * @param {(group: any) => unknown} figureOf
 */
function total(groups, figureOf) {
  let sum = 0;
  for (const group of groups) {
    const value = figureOf(group);
    if (typeof value !== "number" || !(value >= 0)) throw new Error("cloudflare-shape");
    sum += value;
  }
  return sum;
}

/**
 * The account's usage over the last 30 UTC days, today included, by Worker and by database. Storage is each
 * database's largest size since yesterday, because today's may not be reported yet.
 * @param {PlanUsageEnv} env
 * @param {Date} now
 */
async function readAccount(env, now) {
  const today = Date.parse(now.toISOString().slice(0, 10));
  const from = new Date(today - (WINDOW_DAYS - 1) * DAY_MS).toISOString();
  const response = await fetch(GRAPHQL, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        accountTag: env.CLOUDFLARE_ACCOUNT_ID,
        from,
        to: now.toISOString(),
        fromDay: from.slice(0, 10),
        storageDay: new Date(today - DAY_MS).toISOString().slice(0, 10),
      },
    }),
  });
  if (!response.ok) throw new Error(`cloudflare-${response.status}`);
  const body = /** @type {{ data?: any, errors?: unknown[] | null }} */ (await response.json());
  if (body.errors?.length) throw new Error("cloudflare-graphql");
  const account = body.data?.viewer?.accounts?.[0];
  return {
    workers: complete(account?.workers),
    databases: complete(account?.databases),
    storage: complete(account?.storage),
  };
}

/**
 * @param {Awaited<ReturnType<typeof readAccount>>} account
 * @param {CloudflareSources | null} sources the product's own, or null for the whole account
 * @returns {Partial<Record<PlanMetric, number>>}
 */
function usageOf({ workers, databases, storage }, sources) {
  const own = workers.filter(group => !sources || sources.workers.includes(group.dimensions?.scriptName));
  /** @param {any} group */
  const isOwn = group => !sources || sources.databases.includes(group.dimensions?.databaseId);
  const rows = databases.filter(isOwn);
  return {
    ...((!sources || sources.workers.length > 0) && {
      requests: total(own, group => group.sum?.requests),
      "cpu-ms": Math.round(total(own, group => group.sum?.cpuTimeUs) / 1000),
    }),
    ...((!sources || sources.databases.length > 0) && {
      "rows-read": total(rows, group => group.sum?.rowsRead),
      "rows-written": total(rows, group => group.sum?.rowsWritten),
      "storage-bytes": total(storage.filter(isOwn), group => group.max?.databaseSizeBytes),
    }),
  };
}

/**
 * Replaces the stored Workers and D1 usage with the last 30 days', for each product and the whole account. A failed
 * read keeps the last one, whose time the page shows.
 * @param {PlanUsageEnv} env
 * @param {Date} now
 */
export async function refreshPlanUsage(env, now) {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_ANALYTICS_TOKEN) {
    log(env, "warn", "plan-usage.not-configured", {});
    return;
  }
  const products = await env.DB.prepare("SELECT slug, health_sources FROM products ORDER BY slug").all();
  try {
    const account = await readAccount(env, now);
    const scopes = [{ scope: ACCOUNT, usage: usageOf(account, null) }];
    for (const row of products.results) {
      const sources = cloudflareSourcesOf(row.health_sources);
      if (sources) scopes.push({ scope: String(row.slug), usage: usageOf(account, sources) });
    }
    const insert = env.DB.prepare("INSERT INTO plan_usage (scope, metric, value, read_at) VALUES (?, ?, ?, ?)");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM plan_usage"),
      ...scopes.flatMap(({ scope, usage }) =>
        Object.entries(usage).map(([metric, value]) => insert.bind(scope, metric, value, now.toISOString())),
      ),
    ]);
  } catch (error) {
    log(env, "warn", "plan-usage.failed", {
      errorName: error instanceof Error && /^[a-z0-9-]{1,40}$/.test(error.message) ? error.message : "Error",
    });
  }
}

/**
 * A product's stored usage beside the account's and what the plan includes, or null before the first read or when the
 * product names no Workers or databases.
 * @param {{ DB: import("../lib/db.js").Database }} env
 * @param {string} slug
 * @returns {Promise<PlanUsage | null>}
 */
export async function readPlanUsage(env, slug) {
  const { results } = await env.DB.prepare(
    `SELECT own.metric, own.value AS product, account.value AS account, own.read_at
     FROM plan_usage own JOIN plan_usage account ON account.metric = own.metric AND account.scope = ?
     WHERE own.scope = ?`,
  )
    .bind(ACCOUNT, slug)
    .all();
  if (!results.length) return null;
  const metrics = /** @type {PlanMetric[]} */ (Object.keys(INCLUDED));
  return {
    readAt: String(results[0].read_at),
    rows: metrics.flatMap(metric => {
      const row = results.find(candidate => candidate.metric === metric);
      return row
        ? [{ metric, product: Number(row.product), account: Number(row.account), included: INCLUDED[metric] }]
        : [];
    }),
  };
}
