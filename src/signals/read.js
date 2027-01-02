import { CLAIM_MS, TARGETS } from "../releases/promote.js";
import { GOING_OUT, GOING_OUT_MS, NEEDS_OWNER } from "../releases/store.js";
import { judgeStates } from "./health.js";
import { arrayIn, partsOf } from "./parts.js";
import { alphaStateOf } from "./play.js";
import { readPlanUsage } from "./plan-usage.js";
import { requestSourcesOf } from "./requests.js";

const DAY_MS = 86_400_000;
const STALE_MS = 15 * 60_000;
/** Today's figures are read hourly; past this, two reads have been missed. */
const TODAY_STALE_MS = 2 * 60 * 60_000;
const WINDOW_DAYS = 30;
const MIN_DAYS = 25;
const USAGE_DAYS = 90;
/** How each source's numbers add up: a flow sums over the window, a level is read as it stands, a total grows forever. */
const SHAPES = /** @type {Record<string, "flow" | "level" | "total">} */ ({
  "web-visits": "flow",
  "analytics-engine": "flow",
  "cl-usage": "level",
  "github-downloads": "total",
});

/**
 * @typedef {{ status: string, reason: string | null, link: string | null, checkedAt: string | null }} HealthSignal
 * @typedef {{ day: string, value: number }} Point
 * @typedef {{ value: number | null, series: Point[], change: number | null, today: number | null, current: boolean }} Figure `today` is the day so far, for a figure that adds up by day; `current` is whether the figure takes in today at all
 * @typedef {Figure & { metric: string, label: string, link: string | null, breakdown: boolean }} EngagementSignal
 * @typedef {{ version: string, production: string | null, since: string, releases: number | null, amber: boolean }} BetaSignal
 * @typedef {{ version: string, since: string }} ProductionSignal
 * @typedef {{ target: import("../releases/promote.js").PromoteTarget, tag: string, since: string, overdue: boolean }} PromotionSignal
 * @typedef {{ errorRate: number | null, p95Ms: number | null }} RequestSummary
 * @typedef {{ id: string, name: string, repos: string[], beta: BetaSignal | null, production: ProductionSignal | null, requests: RequestSummary | null, internal: boolean, promoteRepo: string | null, alpha: ({ repo: string, version: string } & import("./play.js").AlphaState) | null, promotion: PromotionSignal | null, health: HealthSignal, engagement: EngagementSignal[], latestRelease?: import("../admin/items.js").LatestRelease | null }} PartSignal
 * @typedef {{ health: HealthSignal, engagement: EngagementSignal[], beta: BetaSignal | null, parts: PartSignal[] }} Signals
 * @typedef {{ name: string, url: string, status: string }} MonitorState
 * @typedef {EngagementSignal & { primary: boolean }} UsageMetric
 * @typedef {{ day: string, requests: number, errorRate: number | null, p95Ms: number | null }} RequestDay
 * @typedef {{ requests: number | null, availability: number | null, errorRate: number | null, p95Ms: number | null, p95Day: string | null, series: RequestDay[] }} RequestFigures
 * @typedef {RequestFigures & { dataset: string, name: string, users: RequestFigures | null }} RequestHealth `users` is null when the dataset doesn't record who called
 * @typedef {{ dashboard: string | null, errors: string | null, latency: string | null, countries: string | null }} HealthLinks where each request figure's detail is in Cloudflare
 * @typedef {{ CLOUDFLARE_ACCOUNT_ID?: string, HEALTH_DASHBOARD_ID?: string, HEALTH_ERRORS_QUERY_ID?: string, HEALTH_LATENCY_QUERY_ID?: string, HEALTH_COUNTRIES_QUERY_ID?: string }} HealthLinksEnv
 * @typedef {{ health: HealthSignal & { monitors: MonitorState[] }, usage: UsageMetric[], requests: RequestHealth[], plan: import("./plan-usage.js").PlanUsage | null, links: HealthLinks, gated: { repo: string, environments: string[] }[] }} ProductDetail
 */

/** @param {number} ms */
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

/** @param {number} current @param {number} previous */
const percent = (current, previous) => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);

/**
 * @param {Record<string, unknown> | undefined} row
 * @param {Date} now
 * @returns {HealthSignal}
 */
function healthOf(row, now) {
  if (!row) return { status: "unknown", reason: "Not checked yet", link: null, checkedAt: null };
  const checkedAt = String(row.checked_at);
  const age = now.getTime() - Date.parse(checkedAt);
  if (age > STALE_MS) {
    const minutes = Math.floor(age / 60_000);
    const reason =
      minutes < 120 ? `Last checked ${minutes} minutes ago` : `Last checked ${Math.floor(minutes / 60)} hours ago`;
    return { status: "unknown", reason, link: null, checkedAt };
  }
  return {
    status: String(row.status),
    reason: row.reason == null ? null : String(row.reason),
    link: row.link == null ? null : String(row.link),
    checkedAt,
  };
}

/** Sources Engage breaks down itself, because nothing else can show their figures in detail. */
const BREAKDOWN = new Set(["analytics-engine", "github-downloads"]);

/**
 * Every engagement entry that names a known source, with the headline ones marked: those marked primary, or the first.
 * @param {unknown} raw
 * @returns {{ source: string, metric: string, label: string, primary: boolean, siteTag: unknown }[]}
 */
function entriesOf(raw) {
  const valid = arrayIn(raw).filter(e => typeof e?.metric === "string" && SHAPES[e.source]);
  const marked = valid.some(e => e.primary === true);
  return valid.map((e, n) => ({
    source: String(e.source),
    metric: String(e.metric),
    label: String(e.label ?? e.metric),
    primary: marked ? e.primary === true : n === 0,
    siteTag: e.siteTag,
  }));
}

/**
 * A part's headline figures: those marked primary, or its first figure when none is.
 * @template {{ primary: boolean }} T
 * @param {T[]} entries
 */
const headlinesOf = entries => {
  const marked = entries.filter(entry => entry.primary);
  return marked.length ? marked : entries.slice(0, 1);
};

const SITE_TAG = /^[a-f0-9]{32}$/;

/**
 * Where a figure leads: Cloudflare's own Web Analytics page for visits, with bots excluded, or nowhere.
 * @param {{ CLOUDFLARE_ACCOUNT_ID?: string }} env
 * @param {ReturnType<typeof entriesOf>[number]} entry
 */
function linkOf(env, entry) {
  if (entry.source !== "web-visits" || !env.CLOUDFLARE_ACCOUNT_ID) return null;
  if (typeof entry.siteTag !== "string" || !SITE_TAG.test(entry.siteTag)) return null;
  const query = new URLSearchParams({ "siteTag~in": entry.siteTag, excludeBots: "Yes" });
  return `https://dash.cloudflare.com/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/web-analytics/overview?${query}`;
}

/**
 * @param {{ CLOUDFLARE_ACCOUNT_ID?: string }} env
 * @param {ReturnType<typeof entriesOf>[number]} entry
 * @param {Figure} figure
 * @returns {EngagementSignal}
 */
const signalOf = (env, entry, figure) => ({
  metric: entry.metric,
  label: entry.label,
  ...figure,
  link: linkOf(env, entry),
  breakdown: BREAKDOWN.has(entry.source),
});

/**
 * Sums a window of daily values, or null when fewer than MIN_DAYS of it are known.
 * @param {Map<string, number>} byDay
 * @param {number} end ms of the window's last day
 */
function windowSum(byDay, end) {
  let sum = 0;
  let known = 0;
  for (let n = 0; n < WINDOW_DAYS; n++) {
    const value = byDay.get(dayOf(end - n * DAY_MS));
    if (value === undefined) continue;
    sum += value;
    known++;
  }
  return known >= MIN_DAYS ? sum : null;
}

/**
 * @param {"flow" | "level" | "total"} shape
 * @param {{ day: string, value: number }[]} rows oldest first, covering at least the last 61 days
 * @param {number} yesterday ms
 * @param {number | undefined} reading today's reading so far, if there's a recent one
 * @param {number} [days] how many days the series covers; the value and change are always over the 30-day window
 * @returns {Figure}
 */
function engagementOf(shape, rows, yesterday, reading, days = WINDOW_DAYS) {
  const windowStart = dayOf(yesterday - (WINDOW_DAYS - 1) * DAY_MS);
  const seriesStart = dayOf(yesterday - (days - 1) * DAY_MS);
  if (shape === "level") {
    const series = rows.filter(row => row.day >= seriesStart);
    const current = reading !== undefined;
    const latest = current ? { day: dayOf(yesterday + DAY_MS), value: reading } : series.at(-1);
    if (!latest) return { value: null, series: [], change: null, today: null, current };
    const before = rows.find(row => row.day === dayOf(Date.parse(latest.day) - WINDOW_DAYS * DAY_MS));
    return {
      value: latest.value,
      series,
      change: before ? percent(latest.value, before.value) : null,
      today: null,
      current,
    };
  }
  /** @type {Map<string, number>} */
  const daily = new Map();
  let today = reading ?? null;
  if (shape === "flow") for (const row of rows) daily.set(row.day, row.value);
  else {
    const totals = new Map(rows.map(row => [row.day, row.value]));
    for (const row of rows) {
      const previous = totals.get(dayOf(Date.parse(row.day) - DAY_MS));
      if (previous !== undefined) daily.set(row.day, Math.max(0, row.value - previous));
    }
    const closing = totals.get(dayOf(yesterday));
    today = reading !== undefined && closing !== undefined ? Math.max(0, reading - closing) : null;
  }
  const series = [...daily].filter(([d]) => d >= seriesStart).map(([d, value]) => ({ day: d, value }));
  const upToDate = { today, current: today !== null };
  if (!series.length) return { value: null, series: [], change: null, ...upToDate };
  const latest = windowSum(daily, yesterday);
  const previous = windowSum(daily, yesterday - WINDOW_DAYS * DAY_MS);
  return {
    value: series.filter(point => point.day >= windowStart).reduce((sum, point) => sum + point.value, 0),
    series,
    change: latest !== null && previous !== null ? percent(latest, previous) : null,
    ...upToDate,
  };
}

/**
 * A dataset's share of requests that failed across the rows, and the latest day's p95.
 * @param {Record<string, unknown>[]} rows oldest first
 * @returns {RequestSummary}
 */
function summariseRequests(rows) {
  const total = rows.reduce((sum, row) => sum + Number(row.requests), 0);
  const errors = rows.reduce((sum, row) => sum + Number(row.server_errors), 0);
  const p95 = rows.at(-1)?.p95_ms;
  return { errorRate: total > 0 ? errors / total : null, p95Ms: p95 == null ? null : Number(p95) };
}

/**
 * A dataset's daily rows as its 30-day figures, its latest p95 and its line.
 * @param {Record<string, unknown>[]} rows oldest first
 * @param {string} windowStart the first of the 30 days
 * @returns {RequestFigures}
 */
function requestFigures(rows, windowStart) {
  const series = rows.map(row => {
    const count = Number(row.requests);
    return {
      day: String(row.day),
      requests: count,
      errorRate: count > 0 ? Number(row.server_errors) / count : null,
      p95Ms: row.p95_ms == null ? null : Number(row.p95_ms),
    };
  });
  const recent = rows.filter(row => String(row.day) >= windowStart);
  const { errorRate } = summariseRequests(recent);
  const timed = series.findLast(day => day.p95Ms !== null);
  return {
    requests: recent.length ? recent.reduce((sum, row) => sum + Number(row.requests), 0) : null,
    availability: errorRate === null ? null : 1 - errorRate,
    errorRate,
    p95Ms: timed?.p95Ms ?? null,
    p95Day: timed?.day ?? null,
    series,
  };
}

/**
 * Looks up a figure's reading so far today, leaving out any too old to call today's.
 * @param {{ DB: import("../lib/db.js").Database }} env
 * @param {Date} now
 */
async function readingsOf(env, now) {
  const { results } = await env.DB.prepare(
    "SELECT product, metric, value FROM metric_today WHERE day = ? AND read_at >= ?",
  )
    .bind(dayOf(now.getTime()), new Date(now.getTime() - TODAY_STALE_MS).toISOString())
    .all();
  const readings = new Map(results.map(row => [`${row.product}/${row.metric}`, Number(row.value)]));
  return (/** @type {string} */ product, /** @type {string} */ metric) => readings.get(`${product}/${metric}`);
}

/** How long a live promotion can take to show in the versions Engage reads. */
const CATCHING_UP_MS = TARGETS.production.approvedMs;

/**
 * Says whether a version is already on its way anywhere, or its promotion to a target is counted as a release or has
 * only just finished.
 * @param {{ DB: import("../lib/db.js").Database }} env
 * @param {Date} now
 */
async function promotionsTakenOf(env, now) {
  const ago = (/** @type {number} */ ms) => new Date(now.getTime() - ms).toISOString();
  const [releases, claims] = await Promise.all([
    env.DB.prepare(
      `SELECT repo, promote_tag, alpha_tag, state, outcome, decided_at, ${NEEDS_OWNER} AS needs_owner, (${GOING_OUT}) AS going_out
       FROM releases WHERE (promote_tag IS NOT NULL OR alpha_tag IS NOT NULL) AND (${NEEDS_OWNER} OR decided_at > ?)`,
    )
      .bind(ago(GOING_OUT_MS), ago(GOING_OUT_MS))
      .all(),
    env.DB.prepare("SELECT repo, tag FROM promote_requests WHERE requested_at >= ?").bind(ago(CLAIM_MS)).all(),
  ]);
  const caughtUpAfter = ago(CATCHING_UP_MS);
  return (
    /** @type {string} */ repo,
    /** @type {import("../releases/promote.js").PromoteTarget} */ target,
    /** @type {string} */ tag,
  ) => {
    const isRepo = (/** @type {Record<string, unknown>} */ row) =>
      String(row.repo).toLowerCase() === repo.toLowerCase();
    const promotes = (/** @type {Record<string, unknown>} */ row) =>
      Object.values(TARGETS).some(({ column }) => row[column] === tag);
    const claimed = Object.values(TARGETS).map(({ claim }) => claim(tag));
    return (
      claims.results.some(row => isRepo(row) && claimed.includes(String(row.tag))) ||
      releases.results.some(
        row =>
          isRepo(row) &&
          promotes(row) &&
          Boolean(
            row.state === "pending" ||
              row.going_out ||
              (row[TARGETS[target].column] === tag &&
                (row.needs_owner || (row.outcome === "live" && String(row.decided_at) > caughtUpAfter))),
          ),
      )
    );
  };
}

/**
 * Where a part's newest version is ready to go, or null when it has nowhere to go or is already on its way.
 * @param {Pick<PartSignal, "alpha" | "beta" | "production" | "promoteRepo">} part
 * @param {Awaited<ReturnType<typeof promotionsTakenOf>>} isTaken
 * @returns {PromotionSignal | null}
 */
function promotionOf({ alpha, beta, production, promoteRepo }, isTaken) {
  const ready = (
    /** @type {PromotionSignal["target"]} */ target,
    /** @type {string} */ repo,
    /** @type {string} */ tag,
  ) =>
    isTaken(repo, target, tag)
      ? null
      : { target, tag, since: /** @type {string} */ ((beta ?? production)?.since), overdue: beta?.amber ?? false };
  if (alpha && alpha.status !== "released" && alpha.status !== "in-review")
    return ready("alpha", alpha.repo, alpha.version);
  if (beta && promoteRepo && (!alpha || alpha.status === "released"))
    return ready("production", promoteRepo, beta.version);
  return null;
}

/**
 * Everything Home shows about each product's health, engagement and beta, read from what the cron jobs stored.
 * @param {{ DB: import("../lib/db.js").Database, CLOUDFLARE_ACCOUNT_ID?: string }} env
 * @param {Date} now
 * @returns {Promise<Record<string, Signals>>}
 */
export async function readSignals(env, now) {
  const yesterday = Date.parse(dayOf(now.getTime())) - DAY_MS;
  const since = dayOf(yesterday - 2 * WINDOW_DAYS * DAY_MS);
  const windowStart = dayOf(yesterday - (WINDOW_DAYS - 1) * DAY_MS);
  const [products, health, snapshots, versions, play, gated, requestRows, readings, isTaken] = await Promise.all([
    env.DB.prepare("SELECT slug, engagement, parts, beta_amber_days FROM products ORDER BY slug").all(),
    env.DB.prepare("SELECT product, status, reason, link, monitors, checked_at FROM health_state").all(),
    env.DB.prepare("SELECT product, metric, day, value FROM metric_snapshots WHERE day >= ? AND day <= ? ORDER BY day")
      .bind(since, dayOf(yesterday))
      .all(),
    env.DB.prepare(
      "SELECT product, part, environment, version, first_seen, ahead_since, releases_ahead FROM deployed_versions",
    ).all(),
    env.DB.prepare("SELECT * FROM play_versions").all(),
    env.DB.prepare("SELECT repo FROM release_repos").all(),
    env.DB.prepare(
      "SELECT product, dataset, day, requests, server_errors, p95_ms FROM request_snapshots WHERE day >= ? AND day <= ? ORDER BY day",
    )
      .bind(windowStart, dayOf(yesterday))
      .all(),
    readingsOf(env, now),
    promotionsTakenOf(env, now),
  ]);
  const gatedRepos = new Set(gated.results.map(row => String(row.repo).toLowerCase()));

  /** @type {Record<string, Signals>} */
  const signals = {};
  for (const row of products.results) {
    const slug = String(row.slug);
    const entries = entriesOf(row.engagement);
    const figureOf = (/** @type {ReturnType<typeof entriesOf>[number]} */ entry) => {
      const rows = snapshots.results
        .filter(s => s.product === slug && s.metric === entry.metric)
        .map(s => ({ day: String(s.day), value: Number(s.value) }));
      return signalOf(env, entry, engagementOf(SHAPES[entry.source], rows, yesterday, readings(slug, entry.metric)));
    };
    const engagement = entries.filter(entry => entry.primary).map(figureOf);
    const healthRow = health.results.find(h => h.product === slug);
    const productHealth = healthOf(healthRow, now);
    const fresh = healthRow !== undefined && now.getTime() - Date.parse(String(healthRow.checked_at)) <= STALE_MS;
    /** @type {MonitorState[]} */
    const states = healthRow ? arrayIn(healthRow.monitors) : [];
    const found = (/** @type {string} */ partId, /** @type {string} */ environment) =>
      versions.results.find(v => v.product === slug && v.part === partId && v.environment === environment);
    const betaOf = (/** @type {string} */ partId) => {
      const production = found(partId, "production");
      const beta = found(partId, "beta");
      if (!beta || beta.version === production?.version) return null;
      const since = String((production && beta.ahead_since) ?? beta.first_seen);
      return {
        version: String(beta.version),
        production: production ? String(production.version) : null,
        since,
        releases: beta.releases_ahead == null ? null : Number(beta.releases_ahead),
        amber: now.getTime() - Date.parse(since) > Number(row.beta_amber_days) * DAY_MS,
      };
    };
    const productionOf = (/** @type {string} */ partId) => {
      const production = found(partId, "production");
      return production ? { version: String(production.version), since: String(production.first_seen) } : null;
    };
    const requestsOf = (/** @type {string} */ dataset) =>
      summariseRequests(requestRows.results.filter(r => r.product === slug && r.dataset === dataset));
    const parts = partsOf(row.parts).map(part => {
      const mine = states.filter(state => part.monitors.includes(state.name));
      const judged = judgeStates(mine);
      const gatedVersions = part.versions && gatedRepos.has(part.versions.repo.toLowerCase()) ? part.versions : null;
      const newest = found(part.id, "beta") ?? found(part.id, "production");
      const releasable = {
        beta: part.versions ? betaOf(part.id) : null,
        production: part.versions ? productionOf(part.id) : null,
        promoteRepo: gatedVersions?.promote ? gatedVersions.repo : null,
        alpha:
          gatedVersions?.alpha && newest
            ? {
                repo: gatedVersions.repo,
                version: String(newest.version),
                ...alphaStateOf(
                  play.results.find(p => p.product === slug && p.part === part.id),
                  String(newest.version),
                  now,
                ),
              }
            : null,
      };
      return {
        id: part.id,
        name: part.name,
        repos: part.repos,
        ...releasable,
        requests: part.requests ? requestsOf(part.requests) : null,
        internal: part.internal,
        promotion: promotionOf(releasable, isTaken),
        health: !part.monitors.length
          ? { status: "unmonitored", reason: null, link: null, checkedAt: productHealth.checkedAt }
          : fresh
            ? { ...judged, checkedAt: productHealth.checkedAt }
            : productHealth,
        engagement: headlinesOf(entries.filter(entry => part.metrics.includes(entry.metric))).map(figureOf),
      };
    });
    const ahead = found("", "production") ? betaOf("") : null;
    signals[slug] = { health: productHealth, engagement, beta: ahead, parts };
  }
  return signals;
}

/**
 * @param {HealthLinksEnv} env
 * @returns {HealthLinks}
 */
function healthLinks(env) {
  /** @param {string} section @param {string | undefined} id */
  const at = (section, id) =>
    env.CLOUDFLARE_ACCOUNT_ID && id
      ? `https://dash.cloudflare.com/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID)}/${section}/${encodeURIComponent(id)}`
      : null;
  return {
    dashboard: at("dashboards", env.HEALTH_DASHBOARD_ID),
    errors: at("observability/queries", env.HEALTH_ERRORS_QUERY_ID),
    latency: at("observability/queries", env.HEALTH_LATENCY_QUERY_ID),
    countries: at("observability/queries", env.HEALTH_COUNTRIES_QUERY_ID),
  };
}

/**
 * One product's Health and Usage pages and which of its repositories are gated, read from what the cron jobs stored.
 * Monitors are the configured ones, each unknown until checked or while the last check is stale.
 * @param {{ DB: import("../lib/db.js").Database, CLOUDFLARE_ACCOUNT_ID?: string } & HealthLinksEnv} env
 * @param {string} slug
 * @param {Date} now
 * @returns {Promise<ProductDetail | null>}
 */
export async function readProduct(env, slug, now) {
  const yesterday = Date.parse(dayOf(now.getTime())) - DAY_MS;
  const since = dayOf(yesterday - USAGE_DAYS * DAY_MS);
  const [product, health, snapshots, repos, requestRows, readings, plan] = await Promise.all([
    env.DB.prepare("SELECT health_sources, engagement FROM products WHERE slug = ?").bind(slug).first(),
    env.DB.prepare("SELECT status, reason, link, monitors, checked_at FROM health_state WHERE product = ?")
      .bind(slug)
      .first(),
    env.DB.prepare(
      "SELECT metric, day, value FROM metric_snapshots WHERE product = ? AND day >= ? AND day <= ? ORDER BY day",
    )
      .bind(slug, since, dayOf(yesterday))
      .all(),
    env.DB.prepare("SELECT repo, environments FROM release_repos WHERE product = ? ORDER BY repo").bind(slug).all(),
    env.DB.prepare(
      "SELECT dataset, day, requests, server_errors, p95_ms, user_requests, user_errors, user_p95_ms FROM request_snapshots WHERE product = ? AND day >= ? AND day <= ? ORDER BY day",
    )
      .bind(slug, since, dayOf(yesterday))
      .all(),
    readingsOf(env, now),
    readPlanUsage(env, slug),
  ]);
  if (!product) return null;
  const fresh = health && now.getTime() - Date.parse(String(health.checked_at)) <= STALE_MS;
  /** @type {MonitorState[]} */
  const stored = fresh ? arrayIn(health.monitors) : [];
  const monitors = arrayIn(product.health_sources, parsed => parsed?.betterStack?.monitors).map(m => {
    const name = String(m.name);
    const url = String(m.url);
    return { name, url, status: stored.find(s => s.name === name && s.url === url)?.status ?? "unknown" };
  });
  const usage = entriesOf(product.engagement).map(entry => {
    const rows = snapshots.results
      .filter(s => s.metric === entry.metric)
      .map(s => ({ day: String(s.day), value: Number(s.value) }));
    return {
      ...signalOf(
        env,
        entry,
        engagementOf(SHAPES[entry.source], rows, yesterday, readings(slug, entry.metric), USAGE_DAYS),
      ),
      primary: entry.primary,
    };
  });
  const windowStart = dayOf(yesterday - (WINDOW_DAYS - 1) * DAY_MS);
  const requests = requestSourcesOf(product.health_sources).map(({ dataset, name }) => {
    const rows = requestRows.results.filter(row => row.dataset === dataset);
    const users = rows
      .filter(row => row.user_requests !== null)
      .map(row => ({
        day: row.day,
        requests: row.user_requests,
        server_errors: row.user_errors,
        p95_ms: row.user_p95_ms,
      }));
    return {
      dataset,
      name,
      ...requestFigures(rows, windowStart),
      users: users.length ? requestFigures(users, windowStart) : null,
    };
  });
  const gated = repos.results.map(row => ({
    repo: String(row.repo),
    environments: arrayIn(row.environments).map(String),
  }));
  return {
    health: { ...healthOf(health ?? undefined, now), monitors },
    usage,
    requests,
    plan,
    links: healthLinks(env),
    gated,
  };
}
