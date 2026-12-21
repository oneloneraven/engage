import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { readBreakdown } from "../src/signals/breakdown.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-11-25T12:00:00.000Z");
const ENGINE = "https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql";
const RELEASES = "https://api.github.com/repos/oneloneraven/deaftly/releases";
/** @type {string} */
let pem;

beforeAll(async () => {
  const keys = /** @type {CryptoKeyPair} */ (
    await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )
  );
  const der = new Uint8Array(/** @type {ArrayBuffer} */ (await crypto.subtle.exportKey("pkcs8", keys.privateKey)));
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
});

const SITE_DOWNLOADS = {
  source: "analytics-engine",
  metric: "site-downloads",
  label: "Downloads from deaftly.com in the last 30 days",
  dataset: "deaftly_downloads",
  primary: true,
  breakdowns: [
    { blob: 2, label: "Came from" },
    { blob: 3, label: "Country" },
  ],
};
const DOWNLOADS = {
  source: "github-downloads",
  metric: "downloads",
  label: "All APK downloads from GitHub",
  repo: "oneloneraven/deaftly",
  assetPattern: "\\.apk$",
};
const VISITS = { source: "web-visits", metric: "visits", label: "Visits", siteTag: "site" };

const testEnv = (overrides = {}) =>
  makeEnv({
    CLOUDFLARE_ACCOUNT_ID: "acct",
    CLOUDFLARE_ANALYTICS_TOKEN: "cf-analytics",
    GITHUB_APP_CLIENT_ID: "123",
    GITHUB_APP_PRIVATE_KEY: pem,
    ...overrides,
  });

/**
 * @param {{ engine?: (sql: string) => Response, releases?: any[][] }} [answers]
 */
function stubSources({ engine = () => Response.json({ data: [] }), releases = [[]] } = {}) {
  /** @type {string[]} */
  const queries = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === ENGINE) {
      queries.push(String(init?.body));
      return engine(String(init?.body));
    }
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.startsWith(RELEASES)) {
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      return Response.json(releases[page - 1] ?? []);
    }
    return new Response("unexpected", { status: 599 });
  });
  return queries;
}

/** @param {unknown[]} engagement */
async function configure(engagement) {
  await baseEnv.DB.prepare("UPDATE products SET engagement = ? WHERE slug = 'deaftly'")
    .bind(JSON.stringify(engagement))
    .run();
}

beforeEach(async () => {
  clearInstallationTokens();
  await baseEnv.DB.exec("UPDATE products SET engagement = '[]'");
});
afterEach(() => vi.restoreAllMocks());

test("an Analytics Engine figure breaks down by each configured blob over the figure's 30 days", async () => {
  await configure([SITE_DOWNLOADS]);
  const queries = stubSources({
    engine: sql =>
      Response.json({
        data: sql.startsWith("SELECT blob2")
          ? [
              { key: "/whats-new/", events: "30" },
              { key: "", events: 4 },
            ]
          : [{ key: "GB", events: "8" }],
      }),
  });
  expect(await readBreakdown(testEnv(), "deaftly", "site-downloads", NOW)).toEqual({
    metric: "site-downloads",
    label: SITE_DOWNLOADS.label,
    span: "last-30-days",
    groups: [
      {
        label: "Came from",
        rows: [
          { key: "/whats-new/", value: 30 },
          { key: "", value: 4 },
        ],
      },
      { label: "Country", rows: [{ key: "GB", value: 8 }] },
    ],
  });
  expect(queries).toContain(
    "SELECT blob2 AS key, SUM(_sample_interval) AS events FROM deaftly_downloads WHERE timestamp >= toDateTime('2026-10-26 00:00:00') AND timestamp < toDateTime('2026-11-25 00:00:00') GROUP BY key ORDER BY events DESC LIMIT 25 FORMAT JSON",
  );
});

test.each([
  ["a blob out of range", { blob: 21, label: "x" }],
  ["a blob that isn't a whole number", { blob: "1; DROP", label: "x" }],
  ["no label", { blob: 1 }],
])("a breakdown with %s is never queried", async (_, dimension) => {
  await configure([{ ...SITE_DOWNLOADS, breakdowns: [dimension] }]);
  const queries = stubSources();
  expect((await readBreakdown(testEnv(), "deaftly", "site-downloads", NOW))?.groups).toEqual([]);
  expect(queries).toEqual([]);
});

test("GitHub downloads break down by release over all time, leaving out releases with no matching asset", async () => {
  await configure([DOWNLOADS]);
  stubSources({
    releases: [
      [
        { tag_name: "v1.1.0", assets: [{ name: "deaftly-1.1.0.apk", download_count: 3 }] },
        { tag_name: "clips", assets: [{ name: "clips.zip", download_count: 487 }] },
        {
          tag_name: "v1.0.0",
          assets: [
            { name: "deaftly-1.0.0.apk", download_count: 10 },
            { name: "notes.txt", download_count: 1 },
          ],
        },
      ],
    ],
  });
  expect(await readBreakdown(testEnv(), "deaftly", "downloads", NOW)).toEqual({
    metric: "downloads",
    label: DOWNLOADS.label,
    span: "all-time",
    groups: [
      {
        label: "Release",
        rows: [
          { key: "v1.1.0", value: 3 },
          { key: "v1.0.0", value: 10 },
        ],
      },
    ],
  });
});

test.each([
  ["a metric the product doesn't have", "nope"],
  ["a figure Cloudflare already breaks down", "visits"],
])("%s has no breakdown", async (_, metric) => {
  await configure([VISITS]);
  stubSources();
  expect(await readBreakdown(testEnv(), "deaftly", metric, NOW)).toBeNull();
});

test.each([
  ["the source is refused", testEnv(), () => new Response("no", { status: 403 })],
  ["the source isn't configured", testEnv({ CLOUDFLARE_ANALYTICS_TOKEN: undefined }), undefined],
])("a breakdown says its source is unavailable when %s", async (_, env, engine) => {
  await configure([SITE_DOWNLOADS]);
  stubSources({ engine });
  await expect(readBreakdown(env, "deaftly", "site-downloads", NOW)).rejects.toThrow("source-unavailable");
});
