import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cloudflareSourcesOf, readPlanUsage, refreshPlanUsage } from "../src/signals/plan-usage.js";
import { readProduct } from "../src/signals/read.js";
import { planAmount, planShare } from "../src/ui/format.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-12-23T14:07:00.000Z");
const LATER = new Date("2026-12-23T15:07:00.000Z");
const testEnv = (overrides = {}) =>
  makeEnv({ CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_ANALYTICS_TOKEN: "cf-analytics", ...overrides });

/** @param {string} scriptName @param {unknown} requests @param {number} cpuTimeUs */
const worker = (scriptName, requests, cpuTimeUs) => ({ dimensions: { scriptName }, sum: { requests, cpuTimeUs } });
/** @param {string} databaseId @param {number} rowsRead @param {number} rowsWritten */
const database = (databaseId, rowsRead, rowsWritten) => ({
  dimensions: { databaseId },
  sum: { rowsRead, rowsWritten },
});
/** @param {string} databaseId @param {number} databaseSizeBytes */
const size = (databaseId, databaseSizeBytes) => ({ dimensions: { databaseId }, max: { databaseSizeBytes } });

const ACCOUNT = {
  workers: [worker("app", 100, 2_000_400), worker("app-beta", 20, 500_000), worker("other", 5, 100)],
  databases: [database("db-1", 1000, 50), database("db-2", 7, 3)],
  storage: [size("db-1", 4096), size("db-2", 1024)],
};

/** @param {() => Response} answer */
function stubGraphql(answer) {
  /** @type {{ url: string, authorization: string | null, body: any }[]} */
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    calls.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("Authorization"),
      body: JSON.parse(String(init?.body)),
    });
    return answer();
  });
  return calls;
}

/** @param {unknown} account */
const accountResponse = account => () => Response.json({ data: { viewer: { accounts: [account] } } });

/** @param {string} slug @param {unknown} cloudflare */
const configure = (slug, cloudflare) =>
  baseEnv.DB.prepare("UPDATE products SET health_sources = ? WHERE slug = ?")
    .bind(JSON.stringify({ cloudflare }), slug)
    .run();

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM plan_usage");
  await baseEnv.DB.exec("UPDATE products SET health_sources = '{}'");
});
afterEach(() => vi.restoreAllMocks());

test("the query asks for 30 UTC days of Workers and D1 usage, and database sizes since yesterday", async () => {
  const calls = stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv(), NOW);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://api.cloudflare.com/client/v4/graphql");
  expect(calls[0].authorization).toBe("Bearer cf-analytics");
  expect(calls[0].body.variables).toEqual({
    accountTag: "acct",
    from: "2026-11-24T00:00:00.000Z",
    to: "2026-12-23T14:07:00.000Z",
    fromDay: "2026-11-24",
    storageDay: "2026-12-22",
  });
  expect(calls[0].body.query.replace(/\s+/g, " ")).toBe(
    "query PlanUsage($accountTag: string!, $from: Time!, $to: Time!, $fromDay: Date!, $storageDay: Date!) { viewer { accounts(filter: { accountTag: $accountTag }) { workers: workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $from, datetime_lt: $to }) { sum { requests cpuTimeUs } dimensions { scriptName } } databases: d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $fromDay }) { sum { rowsRead rowsWritten } dimensions { databaseId } } storage: d1StorageAdaptiveGroups(limit: 10000, filter: { date_geq: $storageDay }) { max { databaseSizeBytes } dimensions { databaseId } } } } }",
  );
});

test("a product's Workers and databases are added up beside the whole account and what the plan includes", async () => {
  await configure("cl", { workers: ["app", "app-beta"], databases: ["db-1"] });
  stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv(), NOW);
  const plan = {
    readAt: NOW.toISOString(),
    rows: [
      { metric: "requests", product: 120, account: 125, included: 10_000_000 },
      { metric: "cpu-ms", product: 2500, account: 2501, included: 30_000_000 },
      { metric: "rows-read", product: 1000, account: 1007, included: 25_000_000_000 },
      { metric: "rows-written", product: 50, account: 53, included: 50_000_000 },
      { metric: "storage-bytes", product: 4096, account: 5120, included: 5_000_000_000 },
    ],
  };
  expect(await readPlanUsage(testEnv(), "cl")).toEqual(plan);
  expect((await readProduct(testEnv(), "cl", NOW))?.plan).toEqual(plan);
});

test("a product with no database shows Workers only, an idle Worker counts zero, and an unconfigured one has none", async () => {
  await configure("brand", { workers: ["idle"] });
  stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv(), NOW);
  expect((await readPlanUsage(testEnv(), "brand"))?.rows.map(row => [row.metric, row.product])).toEqual([
    ["requests", 0],
    ["cpu-ms", 0],
  ]);
  expect(await readPlanUsage(testEnv(), "core")).toBeNull();
});

test("a later read replaces every row, including those of a product no longer configured", async () => {
  await configure("cl", { workers: ["app"] });
  await configure("brand", { workers: ["other"] });
  stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv(), NOW);
  await configure("brand", {});
  vi.restoreAllMocks();
  stubGraphql(accountResponse({ ...ACCOUNT, workers: [worker("app", 7, 0)] }));
  await refreshPlanUsage(testEnv(), LATER);
  const plan = await readPlanUsage(testEnv(), "cl");
  expect(plan?.readAt).toBe(LATER.toISOString());
  expect(plan?.rows[0]).toEqual({ metric: "requests", product: 7, account: 7, included: 10_000_000 });
  expect(await readPlanUsage(testEnv(), "brand")).toBeNull();
});

test.each([
  ["an error status", () => new Response("no", { status: 500 })],
  ["a GraphQL error", () => Response.json({ data: null, errors: [{ message: "no" }] })],
  ["no account", () => Response.json({ data: { viewer: { accounts: [] } } })],
  ["a figure that isn't a number", accountResponse({ ...ACCOUNT, workers: [worker("app", "100", 1)] })],
  ["a list cut short", accountResponse({ ...ACCOUNT, storage: Array.from({ length: 10_000 }, () => size("x", 1)) })],
])("%s keeps the last reading", async (_, answer) => {
  await configure("cl", { workers: ["app"] });
  stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv(), NOW);
  const before = await readPlanUsage(testEnv(), "cl");
  expect(before).not.toBeNull();
  vi.restoreAllMocks();
  stubGraphql(answer);
  await refreshPlanUsage(testEnv(), LATER);
  expect(await readPlanUsage(testEnv(), "cl")).toEqual(before);
});

test("without the analytics token nothing is read", async () => {
  const calls = stubGraphql(accountResponse(ACCOUNT));
  await refreshPlanUsage(testEnv({ CLOUDFLARE_ANALYTICS_TOKEN: undefined }), NOW);
  expect(calls).toEqual([]);
});

test.each(["not json", "null", "{}", '{"cloudflare":{"workers":"app"}}', '{"cloudflare":{"workers":[1]}}'])(
  "config %s names nothing",
  raw => expect(cloudflareSourcesOf(raw)).toBeNull(),
);

test("figures are short, in their own unit, and a small share is never shown as none", () => {
  expect(planAmount("requests", 195_430)).toBe("195 thousand");
  expect(planAmount("cpu-ms", 1_711_128)).toBe("1,711 s");
  expect(planAmount("rows-read", 25_000_000_000)).toBe("25 billion");
  expect(planAmount("storage-bytes", 8_884_224)).toBe("8.88 MB");
  expect(planAmount("storage-bytes", 5_000_000_000)).toBe("5 GB");
  expect([planShare(0, 100), planShare(0.2, 100), planShare(7.4, 100), planShare(120, 100)]).toEqual([
    "0%",
    "Under 1%",
    "7%",
    "120%",
  ]);
});
