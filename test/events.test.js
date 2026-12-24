import { env as baseEnv } from "cloudflare:test";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { removeOldEvents, routeEvents } from "../src/api/events.js";
import { clearAccessKeyCache } from "../src/lib/access.js";
import { claimRelease, createRelease, decideRelease, unclaimRelease } from "../src/releases/store.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv } from "./helpers.js";

const TEAM = "example.cloudflareaccess.com";
const AUD = "events-audience";
const WATCHER = "watcher.access";
const FEED = "https://engage.oneloneraven.com/v1/events";
const NOW = "2026-12-24T21:00:00.000Z";

const b64url = value =>
  btoa(String.fromCharCode(...(typeof value === "string" ? new TextEncoder().encode(value) : value)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

let keys;
let jwk;
beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

async function token(claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const signed = [
    { alg: "RS256", kid: "k1" },
    { aud: [AUD], iss: `https://${TEAM}`, iat: now, exp: now + 300, common_name: WATCHER, ...claims },
  ]
    .map(part => b64url(JSON.stringify(part)))
    .join(".");
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(signed));
  return `${signed}.${b64url(new Uint8Array(signature))}`;
}

const config = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_EVENTS_AUD: AUD, EVENTS_CLIENT_ID: WATCHER };

const ask = async (query = "?after=0", { claims = {}, env = {}, method = "GET", signedIn = true } = {}) =>
  routeEvents(
    new Request(`${FEED}${query}`, {
      method,
      headers: signedIn ? { "Cf-Access-Jwt-Assertion": await token(claims) } : {},
    }),
    makeEnv({ ...config, ...env }),
    { fetchImpl: async () => Response.json({ keys: [jwk] }) },
  );

const events = async () => (await (await ask()).json()).events;
const run = (sql, ...values) =>
  baseEnv.DB.prepare(sql)
    .bind(...values)
    .run();

beforeEach(async () => {
  clearAccessKeyCache();
  for (const table of ["releases", "deployed_versions", "health_state", "play_versions", "alpha_notices", "events"])
    await baseEnv.DB.exec(`DELETE FROM ${table}`);
});

const addRelease = () =>
  createRelease(baseEnv, {
    repo: "oneloneraven/deaftly",
    product: "deaftly",
    environment: "release",
    sha: "abc",
    ref: "v1.2.3",
    runId: 1,
    runAttempt: 1,
    callbackUrl: "https://api.github.com/x",
    installationId: 1,
  });

test("a release's events say it's waiting, then what was decided, with a link to it", async () => {
  const { id } = await addRelease();
  await addRelease();
  await claimRelease(baseEnv, id, "owner@example.test");
  await unclaimRelease(baseEnv, id);
  await decideRelease(baseEnv, id, "rejected", "owner@example.test", "a private note");
  const seen = await events();
  expect(seen.map(event => event.type)).toEqual([
    "release.waiting",
    "release.approved",
    "release.waiting",
    "release.rejected",
  ]);
  expect(seen[0]).toEqual({
    id: expect.any(Number),
    at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    type: "release.waiting",
    product: "deaftly",
    part: "oneloneraven/deaftly",
    version: "v1.2.3",
    detail: "release",
    link: `https://engage.oneloneraven.com/releases/${id}`,
  });
  expect(JSON.stringify(seen)).not.toMatch(/owner@|private/);
});

test("a version going live is an event only when it changes, and beta is called pre-release", async () => {
  const see = (environment, version) =>
    run(
      `INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen)
       VALUES ('deaftly', 'app', ?1, ?2, ?3, ?3)
       ON CONFLICT (product, part, environment) DO UPDATE SET version = excluded.version, last_seen = excluded.last_seen`,
      environment,
      version,
      NOW,
    );
  await see("beta", "v1.1.0");
  await see("beta", "v1.1.0");
  await see("beta", "v1.2.0");
  await see("production", "v1.1.0");
  expect((await events()).map(event => [event.type, event.version, event.detail])).toEqual([
    ["version.live", "v1.1.0", "pre-release"],
    ["version.live", "v1.2.0", "pre-release"],
    ["version.live", "v1.1.0", "production"],
  ]);
});

test("health is an event only when the status changes, without the reason", async () => {
  await run("INSERT INTO health_state (product, status, checked_at) VALUES ('deaftly', 'healthy', ?)", NOW);
  await run("UPDATE health_state SET status = 'healthy'");
  await run("UPDATE health_state SET status = 'failing', reason = 'Site is down'");
  await run("UPDATE health_state SET status = 'healthy', reason = NULL");
  const seen = await events();
  expect(seen.map(event => [event.type, event.detail])).toEqual([
    ["health.changed", "failing"],
    ["health.changed", "healthy"],
  ]);
  expect(JSON.stringify(seen)).not.toContain("Site is down");
  expect(seen[0].link).toBe("https://engage.oneloneraven.com/deaftly");
});

test("Google Play publishing, rejecting, failing and recovering are each one event", async () => {
  await run("INSERT INTO play_versions (product, part, checked_at) VALUES ('deaftly', 'app', ?)", NOW);
  await run("UPDATE play_versions SET alpha_published = 'v1.0.0', alpha_rejected = NULL, production_published = NULL");
  await run("UPDATE play_versions SET alpha_published = 'v1.0.0'");
  for (let i = 0; i < 2; i++) await run("UPDATE play_versions SET read_error = 'google-403'");
  await run("UPDATE play_versions SET read_error = NULL");
  await run("UPDATE play_versions SET alpha_rejected = 'v1.1.0', production_published = 'v1.0.0'");
  const seen = (await events()).map(event => [event.type, event.version, event.detail]);
  expect(seen.slice(0, 3)).toEqual([
    ["play.published", "v1.0.0", "alpha"],
    ["play.read-failed", null, "google-403"],
    ["play.read-recovered", null, null],
  ]);
  expect(seen.slice(3)).toHaveLength(2);
  expect(seen.slice(3)).toEqual(
    expect.arrayContaining([
      ["play.rejected", "v1.1.0", "alpha"],
      ["play.published", "v1.0.0", "production"],
    ]),
  );
});

test("tester emails being sent or failing is an event, and having nobody to tell isn't", async () => {
  for (const [version, outcome] of [
    ["v1.0.0", "sent"],
    ["v1.1.0", "failed"],
    ["v1.2.0", "none"],
  ]) {
    await run("INSERT INTO alpha_notices (product, part, version) VALUES ('deaftly', 'app', ?)", version);
    await run("UPDATE alpha_notices SET outcome = ? WHERE version = ?", outcome, version);
  }
  expect((await events()).map(event => [event.type, event.version])).toEqual([
    ["testers.emailed", "v1.0.0"],
    ["testers.email-failed", "v1.1.0"],
  ]);
});

test("a new reader starts from now, then gets only what's newer, a page at a time", async () => {
  await run("INSERT INTO events (type, product) VALUES ('old', 'deaftly')");
  const { events: none, next } = await (await ask("")).json();
  expect(none).toEqual([]);
  await run(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 101)
     INSERT INTO events (type, product) SELECT 'new', 'deaftly' FROM n`,
  );
  const first = await (await ask(`?after=${next}`)).json();
  expect(first.events).toHaveLength(100);
  expect(first.events.every(event => event.type === "new")).toBe(true);
  const second = await (await ask(`?after=${first.next}`)).json();
  expect(second.events).toHaveLength(1);
  expect(await (await ask(`?after=${second.next}`)).json()).toEqual({ events: [], next: second.next });
});

test("events are deleted after 30 days, and a cursor still works once they've gone", async () => {
  await run("INSERT INTO events (type, product, at) VALUES ('old', 'deaftly', '2026-11-01T00:00:00.000Z')");
  const { next } = await (await ask("")).json();
  await removeOldEvents(makeEnv(), new Date(NOW));
  await run("INSERT INTO events (type, product) VALUES ('new', 'deaftly')");
  expect((await (await ask(`?after=${next}`)).json()).events.map(event => event.type)).toEqual(["new"]);
});

test.each([
  ["no token", { signedIn: false }, 403],
  ["another service's token", { claims: { common_name: "guardian.access" } }, 403],
  ["another application's token", { claims: { aud: ["releases-audience"] } }, 403],
  ["a person's token", { claims: { email: "owner@example.test" } }, 403],
  ["a write", { method: "POST" }, 405],
  ["no settings", { env: { ACCESS_EVENTS_AUD: undefined } }, 503],
])("%s is refused", async (_, options, status) => {
  expect((await ask("?after=0", options)).status).toBe(status);
});

test.each(["?after=-1", "?after=x", "?after=1.5", "?after="])("%s is a bad request", async query => {
  expect((await ask(query)).status).toBe(400);
});

test("the feed answers on the admin host only", async () => {
  const at = url => worker.fetch(new Request(url), makeEnv(config), makeCtx());
  expect((await at(FEED)).status).toBe(403);
  expect((await at("https://engage-api.oneloneraven.com/v1/events")).status).toBe(404);
});
