import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { counts } from "../src/admin/items.js";
import { failingRepositories, readGuardian } from "../src/guardian/read.js";
import { refreshGuardian } from "../src/guardian/snapshot.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv } from "./helpers.js";

const NOW = new Date("2026-11-26T12:00:00.000Z");
const FRESH = "2026-11-26T03:20:00.000Z";
const OLD = "2026-11-24T03:20:00.000Z";
const SECRET = "guardian-client-secret-9c2e";
const config = {
  GUARDIAN_RESULTS_URL: "https://guardian.example.test/v1/results",
  GUARDIAN_CLIENT_ID: "guardian-client-id.access",
  GUARDIAN_CLIENT_SECRET: SECRET,
};
const connected = () => makeEnv(config);

const TITLES = { "deploy-keys": "Deploy keys", ruleset: "Default branch ruleset", "two-factor": "Two-factor" };

/** @param {string} target @param {string} check @param {string} status */
const linksOf = (target, check, status) =>
  status === "fail"
    ? {
        fix: { kind: "accept-record", path: `/?open=record&target=${target}` },
        exceptionPath: `/?open=exception&target=${target}&check=${check}`,
      }
    : { fix: null, exceptionPath: null };

/** @param {string} target @param {string} check */
const failed = (target, check) => ({
  id: check,
  title: TITLES[/** @type {keyof typeof TITLES} */ (check)],
  reason: `${check} failed`,
  ...linksOf(target, check, "fail"),
});

/** @param {string} target @param {string} check @param {string} status @param {string} [checkedAt] */
const result = (target, check, status, checkedAt = FRESH) => ({
  target,
  check,
  title: TITLES[/** @type {keyof typeof TITLES} */ (check)],
  status,
  reason: status === "fail" ? `${check} failed` : "",
  link: status === "fail" ? "https://github.com/x" : null,
  checkedAt,
  ...linksOf(target, check, status),
});

const GUARDIAN = [
  result("engage", "ruleset", "fail"),
  result("engage", "deploy-keys", "fail"),
  result("project-bootstrap", "ruleset", "pass"),
  result("project-bootstrap", "deploy-keys", "unknown"),
  result("deaftly-website", "ruleset", "fail", OLD),
  result("deaftly-website", "deploy-keys", "pass", OLD),
  result("climbing-logbook", "ruleset", "pass"),
  result("climbing-logbook", "deploy-keys", "skipped"),
  result("organisation", "two-factor", "fail"),
];

/** @param {unknown} results */
const answer = (results = GUARDIAN) => stub(async () => Response.json({ standard: { version: "v1.18.0" }, results }));
/** @param {(input: unknown, init?: RequestInit) => Promise<Response>} impl */
const stub = impl => vi.spyOn(globalThis, "fetch").mockImplementation(/** @type {any} */ (impl));

beforeEach(async () => {
  await baseEnv.DB.batch([
    baseEnv.DB.prepare("DELETE FROM guardian_results"),
    baseEnv.DB.prepare("DELETE FROM guardian_snapshot"),
  ]);
});
afterEach(() => vi.restoreAllMocks());

test("a refresh stores Guardian's results and the standard they were checked against", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const read = await readGuardian(connected(), NOW);
  expect(read.connected).toBe(true);
  expect(read.standard).toBe("v1.18.0");
  expect(read.refreshedAt).toBe(NOW.toISOString());
  expect(read.lastError).toBeNull();
  expect(read.stale).toBe(false);
});

test("a refresh replaces the last snapshot, so a repository Guardian dropped goes", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  answer([result("engage", "ruleset", "pass")]);
  await refreshGuardian(connected(), new Date(NOW.getTime() + 300_000));
  const read = await readGuardian(connected(), NOW);
  expect(read.repositories.map(r => r.name)).toEqual(["engage"]);
  expect(read.repositories[0].failing).toBe(0);
});

test("an empty answer clears the snapshot rather than keeping stale failures", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  answer([]);
  await refreshGuardian(connected(), NOW);
  expect((await readGuardian(connected(), NOW)).repositories).toEqual([]);
});

test("a refresh that fails keeps the last results and says why, without the secret", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const later = new Date(NOW.getTime() + 300_000);
  stub(async () => new Response("no", { status: 403 }));
  await refreshGuardian(connected(), later);
  const read = await readGuardian(connected(), later);
  expect(read.repositories).toHaveLength(5);
  expect(read.refreshedAt).toBe(NOW.toISOString());
  expect(read.lastError).toEqual({ at: later.toISOString(), error: "guardian-403" });
  expect(JSON.stringify(await baseEnv.DB.prepare("SELECT * FROM guardian_snapshot").all())).not.toContain(SECRET);
});

test("a malformed answer is recorded as the wrong shape and stores nothing from it", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  answer([result("engage", "ruleset", "pass"), { target: "x" }]);
  await refreshGuardian(connected(), NOW);
  const read = await readGuardian(connected(), NOW);
  expect(read.lastError?.error).toBe("guardian-shape");
  expect(read.repositories).toHaveLength(5);
});

test("a first refresh that fails leaves no results and records the error", async () => {
  stub(async () => {
    throw new TypeError("network down");
  });
  await refreshGuardian(connected(), NOW);
  const read = await readGuardian(connected(), NOW);
  expect(read.refreshedAt).toBeNull();
  expect(read.lastError).toEqual({ at: NOW.toISOString(), error: "unreachable" });
  expect(read.repositories).toEqual([]);
});

test("a recovered refresh clears the error", async () => {
  stub(async () => new Response("no", { status: 500 }));
  await refreshGuardian(connected(), NOW);
  answer();
  await refreshGuardian(connected(), NOW);
  expect((await readGuardian(connected(), NOW)).lastError).toBeNull();
});

test("without configuration a refresh calls nothing and stores nothing", async () => {
  const spy = answer();
  await refreshGuardian(makeEnv(), NOW);
  expect(spy).not.toHaveBeenCalled();
  expect((await baseEnv.DB.prepare("SELECT COUNT(*) AS n FROM guardian_snapshot").first())?.n).toBe(0);
});

test("a snapshot over half an hour old is stale", async () => {
  answer();
  await refreshGuardian(connected(), new Date(NOW.getTime() - 31 * 60_000));
  expect((await readGuardian(connected(), NOW)).stale).toBe(true);
});

test("not connected reads as not connected with no repositories, even over an old snapshot", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const read = await readGuardian(makeEnv(), NOW);
  expect(read).toMatchObject({ connected: false, repositories: [], checks: [], refreshedAt: null });
});

test("results are grouped by product in registry order, then those with no product, each with every check", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const read = await readGuardian(connected(), NOW);
  expect(read.checks).toEqual([
    { id: "ruleset", title: "Default branch ruleset" },
    { id: "deploy-keys", title: "Deploy keys" },
    { id: "two-factor", title: "Two-factor" },
  ]);
  expect(read.repositories.map(r => [r.repo, r.product, r.failing, r.stale])).toEqual([
    ["oneloneraven/climbing-logbook", "cl", 0, false],
    ["oneloneraven/engage", "core", 2, false],
    ["oneloneraven/deaftly-website", "deaftly", 1, true],
    ["organisation", null, 1, false],
    ["oneloneraven/project-bootstrap", null, 0, false],
  ]);
  const [, engage] = read.repositories;
  expect(engage.name).toBe("engage");
  expect(engage.url).toBe("https://github.com/oneloneraven/engage");
  expect(engage.cells.ruleset).toEqual({
    status: "fail",
    reason: "ruleset failed",
    link: "https://github.com/x",
    ...linksOf("engage", "ruleset", "fail"),
  });
  expect(engage.cells["two-factor"]).toEqual({
    status: "n/a",
    reason: "Doesn't apply",
    link: null,
    fix: null,
    exceptionPath: null,
  });
  expect(read.repositories[3]).toMatchObject({ name: "Organisation", url: null });
});

test("a repository maps to its product by name without regard to case", async () => {
  answer([result("Engage", "ruleset", "fail")]);
  await refreshGuardian(connected(), NOW);
  expect((await readGuardian(connected(), NOW)).repositories[0].product).toBe("core");
});

test("counts put each failing repository once on its owner's card, and the rest under no product", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const result = await counts(connected(), NOW);
  expect(result.guardianConnected).toBe(true);
  expect(result.repositoriesFailing).toBe(3);
  expect(result.byProduct.deaftly.repositoriesFailing).toEqual([
    {
      repo: "oneloneraven/deaftly-website",
      name: "deaftly-website",
      failing: 1,
      stale: true,
      checks: [failed("deaftly-website", "ruleset")],
    },
  ]);
  expect(result.byProduct.cl.repositoriesFailing).toEqual([]);
  expect(result.byProduct.core.repositoriesFailing).toEqual([
    {
      repo: "oneloneraven/engage",
      name: "engage",
      failing: 2,
      stale: false,
      checks: [failed("engage", "ruleset"), failed("engage", "deploy-keys")],
    },
  ]);
  expect(result.noProductRepositoriesFailing).toEqual([
    {
      repo: "organisation",
      name: "Organisation",
      failing: 1,
      stale: false,
      checks: [failed("organisation", "two-factor")],
    },
  ]);
});

test("counts say which products have a repository Guardian checks", async () => {
  answer([result("climbing-logbook", "ruleset", "pass"), result("organisation", "two-factor", "pass")]);
  await refreshGuardian(connected(), NOW);
  const { byProduct } = await counts(connected(), NOW);
  expect(byProduct.cl.hasRepositories).toBe(true);
  expect(byProduct.deaftly.hasRepositories).toBe(false);
});

test("counts say Guardian isn't connected, and count no failures, until it is", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const result = await counts(makeEnv(), NOW);
  expect(result.guardianConnected).toBe(false);
  expect(result.repositoriesFailing).toBe(0);
  expect(result.noProductRepositoriesFailing).toEqual([]);
});

test("counts carry the standard and when Guardian's results were read, and nothing until it is connected", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const result = await counts(connected(), NOW);
  expect(result.guardianStandard).toBe("v1.18.0");
  expect(result.guardianRefreshedAt).toBe(NOW.toISOString());
  const bare = await counts(makeEnv(), NOW);
  expect(bare.guardianStandard).toBeNull();
  expect(bare.guardianRefreshedAt).toBeNull();
});

test("counts carry when the oldest reply was first owed, or null when none is", async () => {
  await baseEnv.DB.exec("DELETE FROM items");
  expect((await counts(connected(), NOW)).oldestReplyOwedAt).toBeNull();
  for (const [id, at, junk] of [
    ["o1", "2026-11-25T09:00:00.000Z", 0],
    ["o2", "2026-11-23T09:00:00.000Z", 0],
    ["o3", "2026-11-20T09:00:00.000Z", 1],
  ])
    await baseEnv.DB.prepare(
      "INSERT INTO items (id, product, kind, source, reply_owed_at, junk, created_at, last_activity_at) VALUES (?, 'cl', 'feedback', 'web', ?, ?, ?, ?)",
    )
      .bind(id, at, junk, at, at)
      .run();
  expect((await counts(connected(), NOW)).oldestReplyOwedAt).toBe("2026-11-23T09:00:00.000Z");
  await baseEnv.DB.exec("DELETE FROM items");
});

const adminEnv = (/** @type {Record<string, unknown>} */ over = {}) =>
  makeEnv({
    APP_ENV: "e2e",
    ADMIN_HOST: "localhost",
    ADMIN_ACCESS_CHECK: "off",
    ASSETS: { fetch: async () => new Response("asset") },
    ...over,
  });

test("GET /api/repositories serves the results", async () => {
  answer();
  await refreshGuardian(connected(), NOW);
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request("https://localhost/api/repositories"),
    adminEnv(config),
    /** @type {any} */ (ctx),
  );
  await ctx.settled();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.connected).toBe(true);
  expect(body.repositories).toHaveLength(5);
});

test("GET /api/repositories says so when Guardian isn't connected", async () => {
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request("https://localhost/api/repositories"),
    adminEnv(),
    /** @type {any} */ (ctx),
  );
  await ctx.settled();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ connected: false, repositories: [] });
});

test("the five-minute cron refreshes Guardian's results", async () => {
  const spy = answer();
  const ctx = makeCtx();
  await worker.scheduled(
    { scheduledTime: NOW.getTime(), cron: "*/5 * * * *" },
    adminEnv(config),
    /** @type {any} */ (ctx),
  );
  await ctx.settled();
  expect(spy.mock.calls.some(([url]) => String(url) === config.GUARDIAN_RESULTS_URL)).toBe(true);
  expect((await readGuardian(connected(), NOW)).repositories).toHaveLength(5);
});

test("Engage's own conformance tables are gone", async () => {
  const { results } = await baseEnv.DB.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'conformance%'").all();
  expect(results).toEqual([]);
});

test("the counts say Guardian's results are out of date once the last refresh or most repositories' checks are too old", async () => {
  const at = (/** @type {number} */ minutes) => new Date(NOW.getTime() + minutes * 60_000);
  expect((await failingRepositories(connected(), NOW)).stale).toBe(false);
  answer();
  await refreshGuardian(connected(), NOW);
  expect((await failingRepositories(connected(), at(30))).stale).toBe(false);
  expect((await failingRepositories(connected(), at(31))).stale).toBe(true);
  answer([
    result("engage", "ruleset", "pass", OLD),
    result("project-bootstrap", "ruleset", "pass", OLD),
    result("climbing-logbook", "ruleset", "pass"),
    result("coraxia", "ruleset", "pass"),
    result("cloudflare", "ruleset", "pass"),
  ]);
  await refreshGuardian(connected(), NOW);
  expect((await failingRepositories(connected(), NOW)).stale).toBe(true);
  expect((await counts(connected())).guardianStale).toBe(true);
});

test("a check Guardian no longer runs doesn't make its results look out of date", async () => {
  answer(
    ["engage", "project-bootstrap"].flatMap(target => [
      result(target, "ruleset", "pass"),
      result(target, "deploy-keys", "pass", OLD),
    ]),
  );
  await refreshGuardian(connected(), NOW);
  expect((await failingRepositories(connected(), NOW)).stale).toBe(false);
});
