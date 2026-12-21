import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { reconcileReleases } from "../src/releases/reconcile.js";
import { DISCORD_URL, makeEnv } from "./helpers.js";

const NOW = new Date("2026-12-21T10:00:00Z");
const LOGBOOK = "oneloneraven/climbing-logbook";
const SITE = "oneloneraven/deaftly-website";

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

const testEnv = () => makeEnv({ GITHUB_APP_CLIENT_ID: "123", GITHUB_APP_PRIVATE_KEY: pem });

/** @param {Record<string, unknown>} [overrides] */
const run = (overrides = {}) => ({
  id: 4242,
  head_sha: "abc123",
  head_branch: "main",
  run_attempt: 1,
  ...overrides,
});

/**
 * Stubs GitHub and Discord. `repos` maps a repository to its waiting runs and each run's pending environments, or to a
 * status for a failure. Repositories not listed have no waiting runs.
 * `lookups` maps a run id to the status its own read returns, or to an HTTP error status.
 * @param {Record<string, { runs: { run: Record<string, unknown>, environments: string[] }[] } | number>} repos
 * @param {Record<number, string | number>} [lookups]
 */
function stubGithub(repos, lookups = {}) {
  /** @type {string[]} */
  const discord = [];
  fetchSpy.mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === DISCORD_URL) {
      discord.push(JSON.parse(String(init?.body)).content);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    const waiting = /\/repos\/([^/]+\/[^/]+)\/actions\/runs\?status=waiting&per_page=100$/.exec(url);
    if (waiting) {
      const entry = repos[waiting[1]];
      if (typeof entry === "number") return new Response("{}", { status: entry });
      return Response.json({ workflow_runs: (entry?.runs ?? []).map(r => r.run) });
    }
    const lookup = /\/repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)$/.exec(url);
    if (lookup) {
      const answer = lookups[Number(lookup[1])];
      if (typeof answer === "number") return new Response("{}", { status: answer });
      return answer ? Response.json({ id: Number(lookup[1]), status: answer }) : new Response("{}", { status: 500 });
    }
    const pending = /\/repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/pending_deployments$/.exec(url);
    if (pending) {
      const entry = repos[pending[1]];
      const found = typeof entry === "object" ? entry.runs.find(r => String(r.run.id) === pending[2]) : undefined;
      return Response.json((found?.environments ?? []).map(name => ({ environment: { id: 1, name } })));
    }
    return new Response("unexpected", { status: 599 });
  });
  return discord;
}

const releases = async () =>
  (
    await env.DB.prepare(
      "SELECT repo, product, environment, sha, ref, run_id, run_attempt, promote_tag, callback_url, installation_id, state FROM releases ORDER BY repo, run_id, environment, run_attempt",
    ).all()
  ).results;

/** @param {string} state @param {number | null} attempt */
const seed = (state, attempt) =>
  env.DB.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, run_id, run_attempt, callback_url, installation_id, state, created_at)
     VALUES (?, ?, 'cl', 'production', 'abc123', 4242, ?, 'https://api.github.com/x', 7, ?, '2026-12-21T09:00:00Z')`,
  )
    .bind(`seed-${state}-${attempt}`, LOGBOOK, attempt, state)
    .run();

/** @type {import("vitest").MockInstance} */
let fetchSpy;

beforeEach(async () => {
  await env.DB.exec("DELETE FROM releases");
  clearInstallationTokens();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
});

afterEach(() => vi.restoreAllMocks());

test("a waiting run the webhook never reported becomes a pending release and a ping", async () => {
  const discord = stubGithub({ [LOGBOOK]: { runs: [{ run: run(), environments: ["production"] }] } });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toEqual([
    {
      repo: LOGBOOK,
      product: "cl",
      environment: "production",
      sha: "abc123",
      ref: "main",
      run_id: 4242,
      run_attempt: 1,
      promote_tag: null,
      callback_url: `https://api.github.com/repos/${LOGBOOK}/actions/runs/4242/deployment_protection_rule`,
      installation_id: 42,
      state: "pending",
    },
  ]);
  expect(discord).toHaveLength(1);
  expect(discord[0]).toMatch(
    /^\*\*Release waiting\*\* · Climbing Logbook\nhttps:\/\/engage\.oneloneraven\.com\/releases\//,
  );
});

test("a run without a branch or a usable attempt is recorded with nulls", async () => {
  stubGithub({
    [LOGBOOK]: { runs: [{ run: run({ head_branch: null, run_attempt: 0 }), environments: ["production"] }] },
  });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toMatchObject([{ ref: null, run_attempt: null }]);
});

test("environments that aren't gated and repositories that aren't gated are ignored", async () => {
  const discord = stubGithub({
    [LOGBOOK]: { runs: [{ run: run(), environments: ["preview"] }] },
    "someone/else": { runs: [{ run: run({ id: 9 }), environments: ["production"] }] },
  });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toEqual([]);
  expect(discord).toEqual([]);
  expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("someone/else"))).toBe(false);
});

test("a pending release the webhook already made isn't duplicated or pinged again", async () => {
  await seed("pending", 1);
  const discord = stubGithub({ [LOGBOOK]: { runs: [{ run: run(), environments: ["production"] }] } });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toHaveLength(1);
  expect(discord).toEqual([]);
});

test("a decided release for the same attempt isn't recreated, whatever its state", async () => {
  for (const state of ["approved", "rejected", "expired", "spent"]) {
    await env.DB.exec("DELETE FROM releases");
    await seed(state, 1);
    const discord = stubGithub({ [LOGBOOK]: { runs: [{ run: run(), environments: ["production"] }] } });
    await reconcileReleases(testEnv(), NOW);
    expect(await releases()).toMatchObject([{ state }]);
    expect(discord).toEqual([]);
  }
});

test("a decided release with an unknown attempt isn't recreated either", async () => {
  await seed("approved", null);
  stubGithub({ [LOGBOOK]: { runs: [{ run: run({ run_attempt: 2 }), environments: ["production"] }] } });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toHaveLength(1);
});

test("a new attempt of a decided run is recorded and pinged", async () => {
  await seed("approved", 1);
  const discord = stubGithub({ [LOGBOOK]: { runs: [{ run: run({ run_attempt: 2 }), environments: ["production"] }] } });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toMatchObject([
    { run_attempt: 1, state: "approved" },
    { run_attempt: 2, state: "pending" },
  ]);
  expect(discord).toHaveLength(1);
});

test("one repository's GitHub failure doesn't stop the others", async () => {
  const discord = stubGithub({
    [LOGBOOK]: 500,
    [SITE]: { runs: [{ run: run({ id: 77 }), environments: ["production", "infra"] }] },
  });
  await expect(reconcileReleases(testEnv(), NOW)).resolves.toBeUndefined();
  expect(await releases()).toMatchObject([
    { repo: SITE, run_id: 77, environment: "infra" },
    { repo: SITE, run_id: 77, environment: "production" },
  ]);
  expect(discord).toHaveLength(2);
});

test("a repository GitHub can't be reached for is skipped without throwing", async () => {
  fetchSpy.mockRejectedValue(new Error("network down"));
  await expect(reconcileReleases(testEnv(), NOW)).resolves.toBeUndefined();
  expect(await releases()).toEqual([]);
});

test("Discord hears only about releases that were created", async () => {
  await seed("pending", 1);
  const discord = stubGithub({
    [LOGBOOK]: {
      runs: [
        { run: run(), environments: ["production"] },
        { run: run({ id: 5000 }), environments: ["production"] },
      ],
    },
  });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toHaveLength(2);
  expect(discord).toHaveLength(1);
});

test("a waiting Promote run is recorded with the tag it promotes, and only when it runs on that tag", async () => {
  const promote = {
    event: "workflow_dispatch",
    path: ".github/workflows/promote.yml",
    display_title: "Promote v1.2.3",
    head_branch: "v1.2.3",
  };
  stubGithub({
    [LOGBOOK]: {
      runs: [
        { run: run({ ...promote }), environments: ["production"] },
        { run: run({ ...promote, id: 5000, head_branch: "main" }), environments: ["production"] },
      ],
    },
  });
  await reconcileReleases(testEnv(), NOW);
  expect(await releases()).toMatchObject([
    { run_id: 4242, promote_tag: "v1.2.3" },
    { run_id: 5000, promote_tag: null },
  ]);
});

const stateOf = async () => (await releases()).map(r => r.state);

test("a pending release whose run completed is expired and audited", async () => {
  await seed("pending", 1);
  stubGithub({}, { 4242: "completed" });
  await reconcileReleases(testEnv(), NOW);
  expect(await stateOf()).toEqual(["expired"]);
  const audit = await env.DB.prepare(
    "SELECT actor, action FROM audit_events WHERE target_id = 'seed-pending-1' AND action = 'release.expired'",
  ).all();
  expect(audit.results).toEqual([{ actor: "github", action: "release.expired" }]);
});

test("a pending release whose run GitHub no longer has is expired", async () => {
  await seed("pending", 1);
  stubGithub({}, { 4242: 404 });
  await reconcileReleases(testEnv(), NOW);
  expect(await stateOf()).toEqual(["expired"]);
});

test("a pending release whose run still waits is untouched, with no extra read", async () => {
  await seed("pending", 1);
  stubGithub({ [LOGBOOK]: { runs: [{ run: run(), environments: ["production"] }] } }, { 4242: "completed" });
  await reconcileReleases(testEnv(), NOW);
  expect(await stateOf()).toEqual(["pending"]);
  expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith("/actions/runs/4242"))).toBe(false);
});

test("a pending release whose run is in progress is untouched", async () => {
  await seed("pending", 1);
  stubGithub({}, { 4242: "in_progress" });
  await reconcileReleases(testEnv(), NOW);
  expect(await stateOf()).toEqual(["pending"]);
});

test("a pending release is untouched when its run can't be read", async () => {
  await seed("pending", 1);
  stubGithub({}, { 4242: 500 });
  await reconcileReleases(testEnv(), NOW);
  expect(await stateOf()).toEqual(["pending"]);
});
