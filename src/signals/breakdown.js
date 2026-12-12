import { log } from "../lib/log.js";
import * as analyticsEngine from "./sources/analytics-engine.js";
import * as githubDownloads from "./sources/github-downloads.js";

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;

/**
 * @typedef {{ label: string, rows: { key: string, value: number }[] }} BreakdownGroup
 * @typedef {{ metric: string, label: string, span: "last-30-days" | "all-time", groups: BreakdownGroup[] }} Breakdown
 * @typedef {{ DB: import("../lib/db.js").Database, APP_ENV?: string, RELEASE_VERSION?: string }
 *   & import("./sources/analytics-engine.js").AnalyticsEngineEnv
 *   & import("./sources/github-downloads.js").DownloadsEnv} BreakdownEnv
 */

/** The sources Engage breaks down itself, because nothing else shows their figures in detail. */
const SOURCES = {
  "analytics-engine": { span: /** @type {const} */ ("last-30-days"), source: analyticsEngine },
  "github-downloads": { span: /** @type {const} */ ("all-time"), source: githubDownloads },
};

/**
 * One usage figure broken down by its dimensions, over the same 30 days as the figure where the source keeps history.
 * Null when the product has no such figure or its source isn't one Engage breaks down.
 * @param {BreakdownEnv} env
 * @param {string} slug
 * @param {string} metric
 * @param {Date} now
 * @returns {Promise<Breakdown | null>}
 */
export async function readBreakdown(env, slug, metric, now) {
  const row = await env.DB.prepare("SELECT engagement FROM products WHERE slug = ?").bind(slug).first();
  /** @type {any[]} */
  let entries = [];
  try {
    const parsed = JSON.parse(String(row?.engagement));
    if (Array.isArray(parsed)) entries = parsed;
  } catch {}
  const entry = entries.find(e => e?.metric === metric && Object.hasOwn(SOURCES, e?.source));
  if (!entry) return null;
  const { span, source } = SOURCES[/** @type {keyof typeof SOURCES} */ (entry.source)];
  if (!source.ready(env)) throw new Error("source-unavailable");
  const to = new Date(Date.parse(now.toISOString().slice(0, 10)));
  const from = new Date(to.getTime() - WINDOW_DAYS * DAY_MS);
  try {
    const groups = await source.breakdown(env, entry, from, to);
    return { metric, label: String(entry.label ?? metric), span, groups };
  } catch (error) {
    log(env, "warn", `breakdown.${entry.source}.failed`, {
      product: slug,
      errorName: error instanceof Error && /^[a-z0-9-]{1,40}$/.test(error.message) ? error.message : "Error",
    });
    throw new Error("source-unavailable");
  }
}
