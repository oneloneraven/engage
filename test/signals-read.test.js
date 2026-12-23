import { env as baseEnv } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { readProduct, readSignals } from "../src/signals/read.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-11-25T12:00:00.000Z");
const DAY_MS = 86_400_000;
/** @param {number} n days before yesterday (0 is yesterday) */
const day = n => new Date(Date.parse("2026-11-24") - n * DAY_MS).toISOString().slice(0, 10);
const minutesAgo = (/** @type {number} */ n) => new Date(NOW.getTime() - n * 60_000).toISOString();
const daysAgo = (/** @type {number} */ n) => new Date(NOW.getTime() - n * DAY_MS).toISOString();

/** @param {string} slug @param {string} status @param {{ reason?: string | null, link?: string | null, checkedAt?: string }} [rest] */
async function health(slug, status, { reason = null, link = null, checkedAt = minutesAgo(2) } = {}) {
  await baseEnv.DB.prepare(
    "INSERT INTO health_state (product, status, reason, link, checked_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(slug, status, reason, link, checkedAt)
    .run();
}

/** @param {string} slug @param {unknown[]} engagement */
async function engagement(slug, engagement) {
  await baseEnv.DB.prepare("UPDATE products SET engagement = ? WHERE slug = ?")
    .bind(JSON.stringify(engagement), slug)
    .run();
}

/** @param {string} metric @param {[number, number][]} rows [days before yesterday, value] */
async function snapshots(metric, rows) {
  await baseEnv.DB.batch(
    rows.map(([n, value]) =>
      baseEnv.DB.prepare("INSERT INTO metric_snapshots (product, metric, day, value) VALUES ('cl', ?, ?, ?)").bind(
        metric,
        day(n),
        value,
      ),
    ),
  );
}

/** @param {string} environment @param {string} version @param {string} firstSeen */
async function deployed(environment, version, firstSeen) {
  await baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, environment, version, first_seen, last_seen) VALUES ('cl', ?, ?, ?, ?)",
  )
    .bind(environment, version, firstSeen, minutesAgo(1))
    .run();
}

const VISITS = { source: "web-visits", metric: "visits", label: "Visits in the last 30 days", primary: true };
const ACTIVE = { source: "cl-usage", metric: "active-users", label: "Active climbers", primary: true };
const DOWNLOADS = { source: "github-downloads", metric: "downloads", label: "Downloads", primary: true };

beforeEach(async () => {
  for (const table of ["health_state", "metric_snapshots", "metric_today", "deployed_versions", "request_snapshots"])
    await baseEnv.DB.exec(`DELETE FROM ${table}`);
  await baseEnv.DB.exec(
    "UPDATE products SET engagement = '[]', health_sources = '{}', parts = '[]', beta_amber_days = 7",
  );
});

test("fresh health comes back as stored", async () => {
  await health("cl", "failing", { reason: "Climbing Logbook app is down", link: "https://uptime.example/1" });
  const signals = await readSignals(makeEnv(), NOW);
  expect(signals.cl.health).toEqual({
    status: "failing",
    reason: "Climbing Logbook app is down",
    link: "https://uptime.example/1",
    checkedAt: minutesAgo(2),
  });
});

test("health older than 15 minutes is unknown, saying when it was last checked", async () => {
  await health("cl", "healthy", { checkedAt: minutesAgo(40) });
  const signals = await readSignals(makeEnv(), NOW);
  expect(signals.cl.health).toMatchObject({ status: "unknown", reason: "Last checked 40 minutes ago", link: null });
});

test("a product never checked is unknown", async () => {
  const signals = await readSignals(makeEnv(), NOW);
  expect(signals.deaftly.health).toEqual({ status: "unknown", reason: "Not checked yet", link: null, checkedAt: null });
});

test("no engagement configured is empty, and configured but empty has no number", async () => {
  expect((await readSignals(makeEnv(), NOW)).cl.engagement).toEqual([]);
  await engagement("cl", [VISITS]);
  expect((await readSignals(makeEnv(), NOW)).cl.engagement).toEqual([
    {
      metric: "visits",
      label: VISITS.label,
      value: null,
      series: [],
      change: null,
      today: null,
      current: false,
      link: null,
      breakdown: false,
    },
  ]);
});

test("every figure marked primary is a headline, in config order", async () => {
  await engagement("cl", [
    { source: "analytics-engine", metric: "site-downloads", label: "Site", dataset: "d", primary: true },
    { ...VISITS, primary: false },
    { ...DOWNLOADS },
  ]);
  const headlines = (await readSignals(makeEnv(), NOW)).cl.engagement;
  expect(headlines.map(m => [m.metric, m.breakdown, m.link])).toEqual([
    ["site-downloads", true, null],
    ["downloads", true, null],
  ]);
});

test("with none marked primary, the first figure is the headline", async () => {
  await engagement("cl", [
    { ...VISITS, primary: false },
    { ...ACTIVE, primary: false },
  ]);
  expect((await readSignals(makeEnv(), NOW)).cl.engagement.map(m => m.metric)).toEqual(["visits"]);
});

test("visits link to the site's Web Analytics page with bots excluded", async () => {
  const siteTag = "3e3c07946d22447ebbb71a4672c26f20";
  await engagement("cl", [{ ...VISITS, siteTag }]);
  const [visits] = (await readSignals(makeEnv({ CLOUDFLARE_ACCOUNT_ID: "4f63d74beb21402b8622361525ab4868" }), NOW)).cl
    .engagement;
  expect(visits.link).toBe(
    `https://dash.cloudflare.com/4f63d74beb21402b8622361525ab4868/web-analytics/overview?siteTag%7Ein=${siteTag}&excludeBots=Yes`,
  );
  expect(visits.breakdown).toBe(false);
});

test.each([
  ["no account id", {}, "3e3c07946d22447ebbb71a4672c26f20"],
  ["a malformed site tag", { CLOUDFLARE_ACCOUNT_ID: "acct" }, "site&x=1"],
])("visits have no link with %s", async (_, overrides, siteTag) => {
  await engagement("cl", [{ ...VISITS, siteTag }]);
  expect((await readSignals(makeEnv(overrides), NOW)).cl.engagement[0].link).toBeNull();
});

test("visits sum the last 30 days, with the change on the 30 before", async () => {
  await engagement("cl", [
    { ...VISITS, primary: false },
    { ...VISITS, metric: "other", primary: false },
  ]);
  await snapshots("visits", [
    ...Array.from({ length: 30 }, (_, n) => /** @type {[number, number]} */ ([n, 12])),
    ...Array.from({ length: 30 }, (_, n) => /** @type {[number, number]} */ ([n + 30, 10])),
  ]);
  const {
    engagement: [result],
  } = (await readSignals(makeEnv(), NOW)).cl;
  expect(result?.value).toBe(360);
  expect(result?.change).toBe(20);
  expect(result?.series).toHaveLength(30);
  expect(result?.series[29]).toEqual({ day: day(0), value: 12 });
});

test("no change until both windows have at least 25 days", async () => {
  await engagement("cl", [VISITS]);
  await snapshots("visits", [
    ...Array.from({ length: 30 }, (_, n) => /** @type {[number, number]} */ ([n, 12])),
    ...Array.from({ length: 24 }, (_, n) => /** @type {[number, number]} */ ([n + 30, 10])),
  ]);
  expect((await readSignals(makeEnv(), NOW)).cl.engagement[0]?.change).toBeNull();
});

test("no change from a previous month of zero", async () => {
  await engagement("cl", [VISITS]);
  await snapshots("visits", [
    ...Array.from({ length: 30 }, (_, n) => /** @type {[number, number]} */ ([n, 12])),
    ...Array.from({ length: 30 }, (_, n) => /** @type {[number, number]} */ ([n + 30, 0])),
  ]);
  expect((await readSignals(makeEnv(), NOW)).cl.engagement[0]?.change).toBeNull();
});

test("a rolling figure shows its latest value against 30 days before", async () => {
  await engagement("cl", [ACTIVE]);
  await snapshots("active-users", [
    [0, 9],
    [1, 8],
    [30, 12],
  ]);
  const {
    engagement: [result],
  } = (await readSignals(makeEnv(), NOW)).cl;
  expect(result).toMatchObject({ label: ACTIVE.label, value: 9, change: -25 });
  expect(result?.series.map(point => point.value)).toEqual([8, 9]);
});

test("a rolling figure with no value 30 days before has no change", async () => {
  await engagement("cl", [ACTIVE]);
  await snapshots("active-users", [[0, 9]]);
  expect((await readSignals(makeEnv(), NOW)).cl.engagement[0]).toMatchObject({ value: 9, change: null });
});

test("download totals become downloads per day, never negative", async () => {
  await engagement("cl", [DOWNLOADS]);
  await snapshots("downloads", [
    [3, 100],
    [2, 104],
    [1, 103],
    [0, 110],
  ]);
  const {
    engagement: [result],
  } = (await readSignals(makeEnv(), NOW)).cl;
  expect(result?.series).toEqual([
    { day: day(2), value: 4 },
    { day: day(1), value: 0 },
    { day: day(0), value: 7 },
  ]);
  expect(result?.value).toBe(11);
});

test("beta shows when its version differs from production's, amber after the configured days", async () => {
  await deployed("production", "v1.14.0", daysAgo(20));
  await deployed("beta", "v1.15.0", daysAgo(3));
  expect((await readSignals(makeEnv(), NOW)).cl.beta).toEqual({
    version: "v1.15.0",
    production: "v1.14.0",
    since: daysAgo(3),
    releases: null,
    amber: false,
  });
  await baseEnv.DB.exec("UPDATE products SET beta_amber_days = 2 WHERE slug = 'cl'");
  expect((await readSignals(makeEnv(), NOW)).cl.beta?.amber).toBe(true);
});

test("no beta badge when versions match or either is missing", async () => {
  await deployed("production", "v1.15.0", daysAgo(1));
  expect((await readSignals(makeEnv(), NOW)).cl.beta).toBeNull();
  await deployed("beta", "v1.15.0", daysAgo(3));
  expect((await readSignals(makeEnv(), NOW)).cl.beta).toBeNull();
});

const APP = { id: "101", name: "Climbing Logbook app", url: "https://uptime.example/101" };
const BETA = { id: "102", name: "Climbing Logbook beta", url: "https://uptime.example/102" };

/** @param {{ name: string, url: string, status: string }[]} monitors @param {string} checkedAt */
async function monitorState(monitors, checkedAt) {
  await baseEnv.DB.prepare(
    "INSERT INTO health_state (product, status, reason, link, monitors, checked_at) VALUES ('cl', 'failing', ?, ?, ?, ?)",
  )
    .bind("Climbing Logbook app is down", APP.url, JSON.stringify(monitors), checkedAt)
    .run();
}

test("a product's health lists each configured monitor with its last status", async () => {
  await baseEnv.DB.prepare("UPDATE products SET health_sources = ? WHERE slug = 'cl'")
    .bind(JSON.stringify({ betterStack: { monitors: [APP, BETA] } }))
    .run();
  await monitorState([{ name: APP.name, url: APP.url, status: "down" }], minutesAgo(2));
  const detail = await readProduct(makeEnv(), "cl", NOW);
  expect(detail?.health).toMatchObject({ status: "failing", reason: "Climbing Logbook app is down" });
  expect(detail?.health.monitors).toEqual([
    { name: APP.name, url: APP.url, status: "down" },
    { name: BETA.name, url: BETA.url, status: "unknown" },
  ]);
});

test("a stale check leaves every monitor unknown", async () => {
  await baseEnv.DB.prepare("UPDATE products SET health_sources = ? WHERE slug = 'cl'")
    .bind(JSON.stringify({ betterStack: { monitors: [APP] } }))
    .run();
  await monitorState([{ name: APP.name, url: APP.url, status: "down" }], minutesAgo(40));
  const detail = await readProduct(makeEnv(), "cl", NOW);
  expect(detail?.health.status).toBe("unknown");
  expect(detail?.health.monitors.map(m => m.status)).toEqual(["unknown"]);
});

test("a product with nothing set up has no monitors, no usage and nothing gated", async () => {
  const repos = await baseEnv.DB.prepare("SELECT * FROM release_repos WHERE product = 'cl'").all();
  await baseEnv.DB.exec("DELETE FROM release_repos WHERE product = 'cl'");
  const detail = await readProduct(makeEnv(), "cl", NOW).finally(() =>
    baseEnv.DB.batch(
      repos.results.map(r =>
        baseEnv.DB.prepare("INSERT INTO release_repos (repo, product, environments) VALUES (?, ?, ?)").bind(
          r.repo,
          r.product,
          r.environments,
        ),
      ),
    ),
  );
  expect(detail).toEqual({
    health: { status: "unknown", reason: "Not checked yet", link: null, checkedAt: null, monitors: [] },
    usage: [],
    requests: [],
    plan: null,
    links: { dashboard: null, errors: null, latency: null, countries: null },
    gated: [],
  });
});

test("a product's detail links to the dashboard and saved queries the configuration names", async () => {
  const ids = {
    HEALTH_DASHBOARD_ID: "board",
    HEALTH_ERRORS_QUERY_ID: "errors",
    HEALTH_LATENCY_QUERY_ID: "latency",
  };
  const links = async (/** @type {Record<string, string>} */ vars) =>
    (await readProduct({ ...makeEnv(), ...vars }, "cl", NOW))?.links;
  expect(await links({ ...ids, CLOUDFLARE_ACCOUNT_ID: "acct" })).toEqual({
    dashboard: "https://dash.cloudflare.com/acct/dashboards/board",
    errors: "https://dash.cloudflare.com/acct/observability/queries/errors",
    latency: "https://dash.cloudflare.com/acct/observability/queries/latency",
    countries: null,
  });
  expect(await links(ids)).toEqual({ dashboard: null, errors: null, latency: null, countries: null });
});

test("usage lists every metric with 90 days of series, its value and change still over 30", async () => {
  const daily = Array.from({ length: 90 }, (_, n) => /** @type {[number, number]} */ ([n, n < 30 ? 2 : 1]));
  await engagement("cl", [{ ...VISITS, primary: false }, ACTIVE, { source: "nowhere", metric: "x" }]);
  await snapshots("visits", daily);
  await snapshots("active-users", [[0, 7]]);
  const usage = (await readProduct(makeEnv(), "cl", NOW))?.usage;
  expect(usage?.map(m => [m.label, m.primary, m.value, m.change, m.series.length])).toEqual([
    [VISITS.label, false, 60, 100, 90],
    [ACTIVE.label, true, 7, null, 1],
  ]);
});

test("gated repositories come with their environments", async () => {
  expect((await readProduct(makeEnv(), "deaftly", NOW))?.gated).toEqual([
    { repo: "oneloneraven/deaftly", environments: ["release"] },
    { repo: "oneloneraven/deaftly-website", environments: ["production", "infra"] },
  ]);
});

test("an unknown product is null", async () => {
  expect(await readProduct(makeEnv(), "nope", NOW)).toBeNull();
});

/** @param {unknown[]} parts */
async function parts(parts) {
  await baseEnv.DB.prepare("UPDATE products SET parts = ? WHERE slug = 'cl'").bind(JSON.stringify(parts)).run();
}

test("a product without parts has none", async () => {
  expect((await readSignals(makeEnv(), NOW)).cl.parts).toEqual([]);
});

test("each part judges only its own monitors and shows only its own figures", async () => {
  await engagement("cl", [VISITS, { ...ACTIVE, primary: false }, { ...DOWNLOADS, primary: false }]);
  await parts([
    { id: "app", name: "App", monitors: [APP.name], metrics: ["active-users", "downloads"], repos: ["r/app"] },
    { id: "site", name: "Website", monitors: [BETA.name], metrics: ["visits"], repos: [] },
    { id: "docs", name: "Docs", monitors: [], metrics: [], repos: [] },
  ]);
  await monitorState(
    [
      { name: APP.name, url: APP.url, status: "down" },
      { name: BETA.name, url: BETA.url, status: "up" },
    ],
    minutesAgo(2),
  );
  const [app, site, docs] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(app).toMatchObject({
    id: "app",
    name: "App",
    repos: ["r/app"],
    health: { status: "failing", reason: "Climbing Logbook app is down", link: APP.url },
  });
  expect(app.engagement.map(m => m.metric)).toEqual(["active-users"]);
  expect(site.health).toMatchObject({ status: "healthy", reason: null });
  expect(site.engagement.map(m => m.metric)).toEqual(["visits"]);
  expect(docs.health.status).toBe("unmonitored");
  expect(docs.engagement).toEqual([]);
});

test("a part's health is unknown, with the product's reason, when the last check is stale", async () => {
  await parts([{ id: "app", name: "App", monitors: [APP.name], metrics: [], repos: [] }]);
  await monitorState([{ name: APP.name, url: APP.url, status: "up" }], minutesAgo(60));
  const [app] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(app.health).toMatchObject({ status: "unknown", reason: "Last checked 60 minutes ago" });
});

test.each([
  ["no id", { name: "App" }],
  ["an id with spaces", { id: "the app", name: "App" }],
  ["no name", { id: "app" }],
])("a part with %s is left out", async (_, part) => {
  await parts([part]);
  expect((await readSignals(makeEnv(), NOW)).cl.parts).toEqual([]);
});

/** @param {string} environment @param {string} version @param {string} firstSeen */
async function partDeployed(environment, version, firstSeen) {
  await baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES ('cl', 'site', ?, ?, ?, ?)",
  )
    .bind(environment, version, firstSeen, minutesAgo(1))
    .run();
}

const SITE = {
  id: "site",
  name: "Website",
  repos: ["a/site"],
  versions: { source: "github-releases", repo: "a/site" },
};

/** @param {string} product @param {string} dataset @param {number} n @param {number} requests @param {number} errors @param {number | null} p95 */
async function requestDay(product, dataset, n, requests, errors, p95) {
  await baseEnv.DB.prepare(
    "INSERT INTO request_snapshots (product, dataset, day, requests, server_errors, p95_ms) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(product, dataset, day(n), requests, errors, p95)
    .run();
}

test("a part has its production version and since when, beside its beta", async () => {
  await parts([SITE]);
  await partDeployed("production", "v1.0.0", daysAgo(20));
  await partDeployed("beta", "v1.1.0", daysAgo(3));
  const [site] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(site.production).toEqual({ version: "v1.0.0", since: daysAgo(20) });
  expect(site.beta).toMatchObject({ version: "v1.1.0", production: "v1.0.0" });
});

test("a part with a beta and no production read keeps its beta", async () => {
  await parts([SITE]);
  await partDeployed("beta", "v1.1.0", daysAgo(3));
  const [site] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(site.production).toBeNull();
  expect(site.beta).toEqual({ version: "v1.1.0", production: null, since: daysAgo(3), releases: null, amber: false });
});

test("a part's request health covers its own dataset over the 30 days to yesterday", async () => {
  await parts([
    { ...SITE, requests: "site_requests" },
    { id: "app", name: "App" },
    { id: "new", name: "New", requests: "new_requests" },
  ]);
  await requestDay("cl", "site_requests", 1, 300, 3, 900);
  await requestDay("cl", "site_requests", 0, 100, 5, 120);
  await requestDay("cl", "site_requests", 30, 1000, 1000, 5000);
  await requestDay("cl", "other_requests", 0, 50, 50, 1);
  await requestDay("deaftly", "site_requests", 0, 50, 50, 1);
  const [site, app, fresh] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(site.requests).toEqual({ errorRate: 8 / 400, p95Ms: 120 });
  expect(app.requests).toBeNull();
  expect(fresh.requests).toEqual({ errorRate: null, p95Ms: null });
});

test("a part says whether it's an internal tool", async () => {
  await parts([
    { ...SITE, internal: true },
    { id: "app", name: "App" },
  ]);
  expect((await readSignals(makeEnv(), NOW)).cl.parts.map(part => part.internal)).toEqual([true, false]);
});

test("readSignals reads request snapshots once, however many parts want them", async () => {
  await parts([
    { id: "a", name: "A", requests: "a_requests" },
    { id: "b", name: "B", requests: "b_requests" },
  ]);
  const prepare = vi.spyOn(baseEnv.DB, "prepare");
  try {
    await readSignals(makeEnv(), NOW);
    expect(prepare.mock.calls.filter(([sql]) => sql.includes("request_snapshots"))).toHaveLength(1);
  } finally {
    prepare.mockRestore();
  }
});

test("a part without a version source has no production version, even with one stored", async () => {
  await parts([{ id: "site", name: "Website" }]);
  await partDeployed("production", "v1.0.0", daysAgo(20));
  const [site] = (await readSignals(makeEnv(), NOW)).cl.parts;
  expect(site.production).toBeNull();
});

/** @param {string} metric @param {number} value @param {{ day?: string, readAt?: string }} [rest] */
async function reading(metric, value, { day: on = day(-1), readAt = minutesAgo(40) } = {}) {
  await baseEnv.DB.prepare("INSERT INTO metric_today (product, metric, day, value, read_at) VALUES ('cl', ?, ?, ?, ?)")
    .bind(metric, on, value, readAt)
    .run();
}

test("today so far sits beside a figure, whose 30 days and line stay on finished days", async () => {
  await engagement("cl", [VISITS]);
  await snapshots("visits", [
    [0, 12],
    [1, 8],
  ]);
  await reading("visits", 5);
  const [visits] = (await readSignals(makeEnv(), NOW)).cl.engagement;
  expect(visits).toMatchObject({ value: 20, today: 5, current: true });
  expect(visits.series.at(-1)).toEqual({ day: day(0), value: 12 });
  expect((await readProduct(makeEnv(), "cl", NOW))?.usage[0]).toMatchObject({ value: 20, today: 5, current: true });
});

test("a rolling figure shows today's reading itself, against 30 days before today", async () => {
  await engagement("cl", [ACTIVE]);
  await snapshots("active-users", [
    [29, 10],
    [0, 14],
  ]);
  await reading("active-users", 15);
  const [active] = (await readSignals(makeEnv(), NOW)).cl.engagement;
  expect(active).toMatchObject({ value: 15, change: 50, today: null, current: true });
  expect(active.series.at(-1)).toEqual({ day: day(0), value: 14 });
});

test("today's downloads are the running total less yesterday's closing one, never negative", async () => {
  await engagement("cl", [DOWNLOADS]);
  await snapshots("downloads", [
    [1, 100],
    [0, 104],
  ]);
  await reading("downloads", 111);
  const today = async () => (await readSignals(makeEnv(), NOW)).cl.engagement[0];
  expect(await today()).toMatchObject({ value: 4, today: 7, current: true });
  await baseEnv.DB.exec("UPDATE metric_today SET value = 90");
  expect(await today()).toMatchObject({ today: 0 });
  await baseEnv.DB.prepare("DELETE FROM metric_snapshots WHERE day = ?").bind(day(0)).run();
  expect(await today()).toMatchObject({ today: null, current: false });
});

test.each([
  ["yesterday's", { day: day(0) }],
  ["over two hours old", { readAt: minutesAgo(121) }],
])("a reading that's %s isn't today's", async (_, rest) => {
  await engagement("cl", [VISITS, ACTIVE]);
  await snapshots("visits", [[0, 12]]);
  await snapshots("active-users", [[0, 14]]);
  await reading("visits", 5, rest);
  await reading("active-users", 15, rest);
  const figures = (await readSignals(makeEnv(), NOW)).cl.engagement;
  expect(figures.map(f => [f.value, f.today, f.current])).toEqual([
    [12, null, false],
    [14, null, false],
  ]);
});
