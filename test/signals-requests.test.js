import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readProduct } from "../src/signals/read.js";
import { snapshotRequests } from "../src/signals/requests.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-12-12T03:17:00.000Z");
const ENGINE = "https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql";
const testEnv = (overrides = {}) =>
  makeEnv({ CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_ANALYTICS_TOKEN: "cf-analytics", ...overrides });

/** @param {(sql: string) => Response} answer */
function stubEngine(answer) {
  /** @type {string[]} */
  const queries = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== ENGINE) return new Response("unexpected", { status: 599 });
    queries.push(String(init?.body));
    return answer(String(init?.body));
  });
  return queries;
}

/** @param {string} slug @param {unknown} sources */
async function configure(slug, sources) {
  await baseEnv.DB.prepare("UPDATE products SET health_sources = ? WHERE slug = ?")
    .bind(JSON.stringify(sources), slug)
    .run();
}

async function stored() {
  return (
    await baseEnv.DB.prepare(
      "SELECT product, dataset, day, requests, server_errors, p95_ms FROM request_snapshots ORDER BY product, dataset, day",
    ).all()
  ).results;
}

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM request_snapshots");
  await baseEnv.DB.exec("UPDATE products SET health_sources = '{}'");
});
afterEach(() => vi.restoreAllMocks());

/** What a day answers when none of its data points say who called. */
const NOBODY = { known: "0", userRequests: "0", userErrors: "0", userP95: 0 };

test("each Worker's production requests are stored per day over the last 90, health checks excluded", async () => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  const queries = stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-10 00:00:00", requests: "500", errors: "1", p95: 120.5, ...NOBODY },
        { day: "2026-12-11 00:00:00", requests: "1030", errors: "0", p95: 181, ...NOBODY },
      ],
    }),
  );
  await snapshotRequests(testEnv(), NOW);
  expect(queries).toEqual([
    "SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS requests, sumIf(_sample_interval, double1 >= 500) AS errors, quantileExactWeighted(0.95)(double2, _sample_interval) AS p95, sumIf(_sample_interval, blob5 != '') AS known, sumIf(_sample_interval, blob5 = 'user') AS userRequests, sumIf(_sample_interval, blob5 = 'user' AND double1 >= 500) AS userErrors, quantileExactWeighted(0.95)(double2, if(blob5 = 'user', _sample_interval, 0)) AS userP95 FROM engage_requests WHERE index1 = 'production' AND blob1 NOT IN ('/api/health', '/-/api/health', '/-/api/health/ready') AND timestamp >= toDateTime('2026-09-13 00:00:00') AND timestamp < toDateTime('2026-12-12 00:00:00') GROUP BY day ORDER BY day FORMAT JSON",
  ]);
  expect(await stored()).toEqual([
    { product: "core", dataset: "engage_requests", day: "2026-12-10", requests: 500, server_errors: 1, p95_ms: 120.5 },
    { product: "core", dataset: "engage_requests", day: "2026-12-11", requests: 1030, server_errors: 0, p95_ms: 181 },
  ]);
});

test("a later run fills in a missed day and updates the days it already had", async () => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  stubEngine(() =>
    Response.json({ data: [{ day: "2026-12-10 00:00:00", requests: "5", errors: "0", p95: 10, ...NOBODY }] }),
  );
  await snapshotRequests(testEnv(), NOW);
  vi.restoreAllMocks();
  stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-10 00:00:00", requests: "6", errors: "0", p95: 11, ...NOBODY },
        { day: "2026-12-11 00:00:00", requests: "7", errors: "0", p95: 12, ...NOBODY },
      ],
    }),
  );
  await snapshotRequests(testEnv(), NOW);
  expect((await stored()).map(row => [row.day, row.requests])).toEqual([
    ["2026-12-10", 6],
    ["2026-12-11", 7],
  ]);
});

test("one dataset failing never stops the others, and an unsafe dataset name is never queried", async () => {
  await configure("core", {
    requests: [
      { dataset: "engage_requests; DROP", name: "Bad" },
      { dataset: "guardian_requests", name: "Guardian" },
      { dataset: "coraxia_requests", name: "Coraxia" },
    ],
  });
  const queries = stubEngine(sql =>
    sql.includes("guardian_requests")
      ? new Response("no", { status: 500 })
      : Response.json({ data: [{ day: "2026-12-11 00:00:00", requests: "3", errors: "0", p95: 9, ...NOBODY }] }),
  );
  await snapshotRequests(testEnv(), NOW);
  expect(queries).toHaveLength(2);
  expect((await stored()).map(row => row.dataset)).toEqual(["coraxia_requests"]);
});

test.each([
  ["an unexpected shape", () => Response.json({ rows: [] })],
  [
    "a count that isn't one",
    () => Response.json({ data: [{ day: "2026-12-11 00:00:00", requests: "x", errors: "0" }] }),
  ],
])("%s stores nothing", async (_, answer) => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  stubEngine(answer);
  await snapshotRequests(testEnv(), NOW);
  expect(await stored()).toEqual([]);
});

test("without the analytics token nothing is queried", async () => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  const queries = stubEngine(() => Response.json({ data: [] }));
  await snapshotRequests(testEnv({ CLOUDFLARE_ANALYTICS_TOKEN: undefined }), NOW);
  expect(queries).toEqual([]);
});

test("a product's health reads 30 days of requests, availability and 5xx rate, and its latest p95", async () => {
  await configure("core", {
    requests: [
      { dataset: "engage_requests", name: "Engage" },
      { dataset: "guardian_requests", name: "Guardian" },
    ],
  });
  const insert = baseEnv.DB.prepare(
    "INSERT INTO request_snapshots (product, dataset, day, requests, server_errors, p95_ms) VALUES ('core', 'engage_requests', ?, ?, ?, ?)",
  );
  await baseEnv.DB.batch([
    insert.bind("2026-10-01", 1000, 1000, 50),
    insert.bind("2026-12-10", 600, 3, 120),
    insert.bind("2026-12-11", 400, 1, 181),
  ]);
  const detail = await readProduct(testEnv(), "core", NOW);
  expect(detail?.requests).toEqual([
    {
      dataset: "engage_requests",
      name: "Engage",
      users: null,
      requests: 1000,
      availability: 0.996,
      errorRate: 0.004,
      p95Ms: 181,
      p95Day: "2026-12-11",
      series: [
        { day: "2026-10-01", requests: 1000, errorRate: 1, p95Ms: 50 },
        { day: "2026-12-10", requests: 600, errorRate: 0.005, p95Ms: 120 },
        { day: "2026-12-11", requests: 400, errorRate: 0.0025, p95Ms: 181 },
      ],
    },
    {
      dataset: "guardian_requests",
      name: "Guardian",
      users: null,
      requests: null,
      availability: null,
      errorRate: null,
      p95Ms: null,
      p95Day: null,
      series: [],
    },
  ]);
});

test("signed-in users' share is stored only for days that record who called", async () => {
  await configure("cl", { requests: [{ dataset: "climbing_logbook_requests", name: "Climbing Logbook" }] });
  const day = { requests: "900", errors: "9", p95: 99 };
  stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-09 00:00:00", ...day, ...NOBODY },
        { day: "2026-12-10 00:00:00", ...day, known: "48", userRequests: "0", userErrors: "0", userP95: 0 },
        { day: "2026-12-11 00:00:00", ...day, known: "68", userRequests: "20", userErrors: "1", userP95: 210 },
      ],
    }),
  );
  await snapshotRequests(testEnv(), NOW);
  const { results } = await baseEnv.DB.prepare(
    "SELECT day, user_requests, user_errors, user_p95_ms FROM request_snapshots ORDER BY day",
  ).all();
  expect(results).toEqual([
    { day: "2026-12-09", user_requests: null, user_errors: null, user_p95_ms: null },
    { day: "2026-12-10", user_requests: 0, user_errors: 0, user_p95_ms: null },
    { day: "2026-12-11", user_requests: 20, user_errors: 1, user_p95_ms: 210 },
  ]);
});

test("signed-in users' figures are read apart from the total, with the p95 of the last day they used it", async () => {
  await configure("cl", { requests: [{ dataset: "climbing_logbook_requests", name: "Climbing Logbook" }] });
  const insert = baseEnv.DB.prepare(
    "INSERT INTO request_snapshots (product, dataset, day, requests, server_errors, p95_ms, user_requests, user_errors, user_p95_ms) VALUES ('cl', 'climbing_logbook_requests', ?, 1000, 10, 90, ?, ?, ?)",
  );
  await baseEnv.DB.batch([
    insert.bind("2026-12-09", null, null, null),
    insert.bind("2026-12-10", 20, 1, 210),
    insert.bind("2026-12-11", 0, 0, null),
  ]);
  const detail = await readProduct(testEnv(), "cl", NOW);
  expect(detail?.requests[0]).toMatchObject({ requests: 3000, errorRate: 0.01, p95Day: "2026-12-11" });
  expect(detail?.requests[0].users).toEqual({
    requests: 20,
    availability: 0.95,
    errorRate: 0.05,
    p95Ms: 210,
    p95Day: "2026-12-10",
    series: [
      { day: "2026-12-10", requests: 20, errorRate: 0.05, p95Ms: 210 },
      { day: "2026-12-11", requests: 0, errorRate: null, p95Ms: null },
    ],
  });
});

test("once a dataset has said who called, a day when nobody signed in is zero, even on a later run", async () => {
  await configure("cl", { requests: [{ dataset: "climbing_logbook_requests", name: "Climbing Logbook" }] });
  const day = { requests: "900", errors: "9", p95: 99 };
  const signedIn = { known: "20", userRequests: "20", userErrors: "1", userP95: 210 };
  const users = async () =>
    (
      await baseEnv.DB.prepare(
        "SELECT day, user_requests, user_errors, user_p95_ms FROM request_snapshots ORDER BY day",
      ).all()
    ).results.map(row => [row.day, row.user_requests, row.user_errors, row.user_p95_ms]);
  stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-08 00:00:00", ...day, ...NOBODY },
        { day: "2026-12-09 00:00:00", ...day, ...signedIn },
        { day: "2026-12-10 00:00:00", ...day, ...NOBODY },
      ],
    }),
  );
  await snapshotRequests(testEnv(), NOW);
  expect(await users()).toEqual([
    ["2026-12-08", null, null, null],
    ["2026-12-09", 20, 1, 210],
    ["2026-12-10", 0, 0, null],
  ]);
  vi.restoreAllMocks();
  stubEngine(() => Response.json({ data: [{ day: "2026-12-11 00:00:00", ...day, ...NOBODY }] }));
  await snapshotRequests(testEnv(), NOW);
  expect((await users()).at(-1)).toEqual(["2026-12-11", 0, 0, null]);
});
