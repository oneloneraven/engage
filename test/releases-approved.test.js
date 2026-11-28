import { env as baseEnv } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { clearAccessKeyCache } from "../src/lib/access.js";
import { routeApprovedRelease } from "../src/api/releases-approved.js";
import { createRelease, decideRelease } from "../src/releases/store.js";
import { makeEnv } from "./helpers.js";

const TEAM = "example.cloudflareaccess.com";
const AUD = "releases-audience";
const GUARDIAN = "guardian-client.access";
const REPO = "oneloneraven/guardian";
const HOST = "https://engage.example.test";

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
  const head = b64url(JSON.stringify({ alg: "RS256", kid: "k1" }));
  const body = b64url(
    JSON.stringify({
      aud: [AUD],
      iss: `https://${TEAM}`,
      iat: now,
      exp: now + 300,
      common_name: GUARDIAN,
      type: "app",
      ...claims,
    }),
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(`${head}.${body}`)),
  );
  return `${head}.${body}.${b64url(signature)}`;
}

const config = {
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_RELEASES_AUD: AUD,
  RELEASES_CLIENT_ID: GUARDIAN,
};
const fetchImpl = async () => Response.json({ keys: [jwk] });

const query = (overrides = {}) =>
  new URLSearchParams({ repo: REPO, environment: "production", run_id: "42", run_attempt: "1", ...overrides });

const ask = async (params = query(), { claims, env = {}, method = "GET", noToken = false } = {}) =>
  routeApprovedRelease(
    new Request(`${HOST}/v1/releases/approved?${params}`, {
      method,
      headers: noToken ? {} : { "Cf-Access-Jwt-Assertion": await token(claims) },
    }),
    makeEnv({ ...config, ...env }),
    { fetchImpl },
  );

const seed = async (fields = {}, decision = "approved") => {
  const { id } = await createRelease(baseEnv, {
    repo: REPO,
    product: "core",
    environment: "production",
    sha: "abc123",
    ref: "v1.0.0",
    runId: 42,
    runAttempt: 1,
    callbackUrl: `https://api.github.com/repos/${REPO}/actions/runs/42/deployment_protection_rule`,
    installationId: 7,
    ...fields,
  });
  if (decision) await decideRelease(baseEnv, id, decision, "owner@example.test");
  return id;
};

beforeEach(async () => {
  clearAccessKeyCache();
  await baseEnv.DB.exec("DELETE FROM releases");
});

describe("the approved-run read", () => {
  test("Guardian's token reads an approved run", async () => {
    const id = await seed();
    const response = await ask();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ approved: true, releaseId: id });
  });

  test("an unknown run is not approved", async () => {
    await seed();
    for (const overrides of [
      { run_id: "43" },
      { run_attempt: "2" },
      { environment: "infra" },
      { repo: "oneloneraven/engage" },
    ]) {
      expect(await (await ask(query(overrides))).json(), JSON.stringify(overrides)).toEqual({
        approved: false,
        releaseId: null,
      });
    }
  });

  test("a release that is waiting, rejected or expired is not approved", async () => {
    for (const [runId, decision] of [
      [50, null],
      [51, "rejected"],
      [52, "expired"],
    ]) {
      await seed({ runId }, decision);
      expect(await (await ask(query({ run_id: String(runId) }))).json()).toEqual({ approved: false, releaseId: null });
    }
  });

  test("an approved release for another attempt of the run does not count", async () => {
    await seed({ runAttempt: 1 });
    expect((await (await ask(query({ run_attempt: "2" }))).json()).approved).toBe(false);
    await seed({ runAttempt: 2 });
    expect((await (await ask(query({ run_attempt: "2" }))).json()).approved).toBe(true);
  });

  test("the repository matches without regard to case", async () => {
    const id = await seed();
    expect(await (await ask(query({ repo: "OneLoneRaven/Guardian" }))).json()).toEqual({
      approved: true,
      releaseId: id,
    });
  });

  test("another token, the owner's sign-in, or no token is refused", async () => {
    await seed();
    for (const options of [
      { claims: { common_name: "someone-else.access" } },
      { claims: { aud: ["another-app"] } },
      { claims: { common_name: undefined, email: "owner@example.test" } },
      { claims: { common_name: GUARDIAN, email: "owner@example.test" } },
      { noToken: true },
    ]) {
      const response = await ask(query(), options);
      expect(response.status, JSON.stringify(options)).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
    }
  });

  test("it answers 503 until the application is configured", async () => {
    await seed();
    for (const missing of ["ACCESS_RELEASES_AUD", "RELEASES_CLIENT_ID", "ACCESS_TEAM_DOMAIN"]) {
      const response = await ask(query(), { env: { [missing]: "" } });
      expect(response.status, missing).toBe(503);
      expect(await response.json()).toEqual({ error: "not-configured" });
    }
  });

  test("malformed parameters are 400", async () => {
    for (const overrides of [
      { repo: "no-slash" },
      { repo: "a/b/c" },
      { environment: "preview" },
      { environment: "beta" },
      { run_id: "0" },
      { run_id: "x" },
      { run_id: "1.5" },
      { run_attempt: "0" },
      { run_attempt: "-1" },
      { run_id: "9".repeat(20) },
    ]) {
      expect((await ask(query(overrides))).status, JSON.stringify(overrides)).toBe(400);
    }
    for (const missing of ["repo", "environment", "run_id", "run_attempt"]) {
      const params = query();
      params.delete(missing);
      expect((await ask(params)).status, missing).toBe(400);
    }
  });

  test("only GET is allowed", async () => {
    expect((await ask(query(), { method: "POST" })).status).toBe(405);
  });
});

test("the admin host serves it to Guardian's token without the owner's sign-in, and nothing else is opened", async () => {
  const { default: worker } = await import("../src/worker.js");
  const id = await seed();
  const env = makeEnv({
    ...config,
    ADMIN_HOST: "engage.example.test",
    APP_ENV: "production",
    OWNER_EMAIL: "owner@example.test",
    ACCESS_AUD: "admin-audience",
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  try {
    const request = async path =>
      new Request(`${HOST}${path}`, { headers: { "Cf-Access-Jwt-Assertion": await token() } });
    const ctx = { waitUntil() {}, passThroughOnException() {} };
    const answer = await worker.fetch(await request(`/v1/releases/approved?${query()}`), env, ctx);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ approved: true, releaseId: id });
    for (const path of ["/api/counts", "/v1/releases", "/v1/releases/approved/x"]) {
      expect((await worker.fetch(await request(path), env, ctx)).status, path).toBe(403);
    }
  } finally {
    globalThis.fetch = original;
  }
});
