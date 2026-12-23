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

test("each Worker's production requests are stored per day over the last 90, health checks excluded", async () => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  const queries = stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-10 00:00:00", requests: "500", errors: "1", p95: 120.5 },
        { day: "2026-12-11 00:00:00", requests: "1030", errors: "0", p95: 181 },
      ],
    }),
  );
  await snapshotRequests(testEnv(), NOW);
  expect(queries).toEqual([
    "SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS requests, sumIf(_sample_interval, double1 >= 500) AS errors, quantileExactWeighted(0.95)(double2, _sample_interval) AS p95 FROM engage_requests WHERE index1 = 'production' AND blob1 NOT IN ('/api/health', '/-/api/health', '/-/api/health/ready') AND timestamp >= toDateTime('2026-09-13 00:00:00') AND timestamp < toDateTime('2026-12-12 00:00:00') GROUP BY day ORDER BY day FORMAT JSON",
  ]);
  expect(await stored()).toEqual([
    { product: "core", dataset: "engage_requests", day: "2026-12-10", requests: 500, server_errors: 1, p95_ms: 120.5 },
    { product: "core", dataset: "engage_requests", day: "2026-12-11", requests: 1030, server_errors: 0, p95_ms: 181 },
  ]);
});

test("a later run fills in a missed day and updates the days it already had", async () => {
  await configure("core", { requests: [{ dataset: "engage_requests", name: "Engage" }] });
  stubEngine(() => Response.json({ data: [{ day: "2026-12-10 00:00:00", requests: "5", errors: "0", p95: 10 }] }));
  await snapshotRequests(testEnv(), NOW);
  vi.restoreAllMocks();
  stubEngine(() =>
    Response.json({
      data: [
        { day: "2026-12-10 00:00:00", requests: "6", errors: "0", p95: 11 },
        { day: "2026-12-11 00:00:00", requests: "7", errors: "0", p95: 12 },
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
      : Response.json({ data: [{ day: "2026-12-11 00:00:00", requests: "3", errors: "0", p95: 9 }] }),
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
      requests: null,
      availability: null,
      errorRate: null,
      p95Ms: null,
      p95Day: null,
      series: [],
    },
  ]);
});
