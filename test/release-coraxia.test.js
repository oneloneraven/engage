import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { CoraxiaUnavailable, coraxiaApproval } from "../src/releases/coraxia.js";
import { reviewRelease } from "../src/releases/review.js";
import { createRelease, getRelease } from "../src/releases/store.js";
import { makeEnv } from "./helpers.js";

const REPO = "oneloneraven/climbing-logbook";
const CORAXIA = "https://coraxia.example.test";
const SECRET = "coraxia-client-secret-7f3a";
const CLIENT_ID = "client-id-123.access";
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

const testEnv = (overrides = {}) =>
  makeEnv({
    GITHUB_APP_CLIENT_ID: "123",
    GITHUB_APP_PRIVATE_KEY: pem,
    CORAXIA_URL: CORAXIA,
    CORAXIA_CLIENT_ID: CLIENT_ID,
    CORAXIA_CLIENT_SECRET: SECRET,
    ...overrides,
  });

/** @param {Record<string, unknown>} [fields] */
const seed = async (fields = {}) =>
  (
    await createRelease(env, {
      repo: REPO,
      product: "cl",
      environment: "production",
      sha: "new-sha",
      ref: "v1.14.0",
      runId: 42,
      runAttempt: 2,
      callbackUrl: `https://api.github.com/repos/${REPO}/actions/runs/42/deployment_protection_rule`,
      installationId: 7,
      ...fields,
    })
  ).id;

/**
 * Stubs Coraxia (`answer` is its JSON, a status for a failure, or "throw") and GitHub, recording every call.
 * @param {{ answer?: unknown, review?: number, delayMs?: number }} [options]
 */
function stub({
  answer = { approved: true, sha: "new-sha", expiresAt: "2026-11-28T12:00:00Z" },
  review = 204,
  delayMs = 0,
} = {}) {
  /** @type {{ method: string, url: string, headers: Record<string, string>, body: any }[]} */
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({
      method: init?.method ?? "GET",
      url,
      headers: /** @type {Record<string, string>} */ (init?.headers ?? {}),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (originOf(url) === CORAXIA) {
      if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
      if (answer === "throw") throw new TypeError("network down");
      if (typeof answer === "number") return new Response("{}", { status: answer });
      if (typeof answer === "string") return new Response(answer, { status: 200 });
      return Response.json(answer);
    }
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.endsWith("/deployment_protection_rule")) return new Response(null, { status: review });
    return new Response("unexpected", { status: 599 });
  });
  return calls;
}

const originOf = (/** @type {string} */ url) => new URL(url).origin;
const protectionCalls = (/** @type {{ url: string }[]} */ calls) =>
  calls.filter(call => call.url.endsWith("/deployment_protection_rule"));
const githubCalls = (/** @type {{ url: string }[]} */ calls) =>
  calls.filter(call => originOf(call.url) === "https://api.github.com");
const row = async (/** @type {string} */ id) =>
  /** @type {any} */ (await env.DB.prepare("SELECT * FROM releases WHERE id = ?").bind(id).first());
const audits = async () =>
  (await env.DB.prepare("SELECT action FROM audit_events WHERE target_type = 'release' ORDER BY id").all()).results.map(
    r => r.action,
  );

beforeEach(async () => {
  await env.DB.exec("DELETE FROM releases");
  await env.DB.exec("DELETE FROM audit_events");
  clearInstallationTokens();
});
afterEach(() => vi.restoreAllMocks());

test("an approval Coraxia holds for the release's sha tells GitHub and records approved", async () => {
  const id = await seed();
  const calls = stub();
  const release = await reviewRelease(testEnv(), id, "approved", "owner@example.test");
  expect(release).toMatchObject({ state: "approved", decidedBy: "owner@example.test" });
  expect(release.decidedAt).not.toBeNull();
  const [review] = protectionCalls(calls);
  expect(review.body).toEqual({ environment_name: "production", state: "approved", comment: "Approved in Coraxia" });
  expect(protectionCalls(calls)).toHaveLength(1);
  expect(await audits()).toEqual(["release.approved"]);
});

test("an approval for another sha leaves the release pending and calls nobody", async () => {
  const id = await seed();
  const calls = stub({ answer: { approved: true, sha: "other-sha", expiresAt: "2026-11-28T12:00:00Z" } });
  await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow(
    "release-approval-mismatch",
  );
  expect((await row(id)).state).toBe("pending");
  expect(githubCalls(calls)).toEqual([]);
  expect(await audits()).toEqual([]);
});

test("no approval in Coraxia leaves the release pending and calls nobody", async () => {
  const id = await seed();
  const calls = stub({ answer: { approved: false, sha: null, expiresAt: null } });
  await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow(
    "release-not-approved-in-coraxia",
  );
  expect((await row(id)).state).toBe("pending");
  expect(githubCalls(calls)).toEqual([]);
});

test("Coraxia unreachable, 403 or 503 leaves the release pending and calls nobody", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const cases = [
    ["throw", "unreachable"],
    [403, "coraxia-403"],
    [503, "coraxia-503"],
    [302, "coraxia-302"],
    ["not json", "coraxia-shape"],
    [{ approved: "yes", sha: null, expiresAt: null }, "coraxia-shape"],
    [{ approved: true, sha: 5, expiresAt: null }, "coraxia-shape"],
    [{ approved: true }, "coraxia-shape"],
    [null, "coraxia-shape"],
  ];
  for (const [answer, reason] of cases) {
    const id = await seed({ runId: Math.floor(Math.random() * 1e9) });
    const calls = stub({ answer });
    const failure = await reviewRelease(testEnv(), id, "approved", "owner@example.test").catch(error => error);
    expect(failure).toBeInstanceOf(CoraxiaUnavailable);
    expect(failure.message).toBe(reason);
    expect((await row(id)).state).toBe("pending");
    expect(githubCalls(calls)).toEqual([]);
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  }
});

test("missing configuration is not-configured, without a request", async () => {
  const id = await seed();
  const calls = stub();
  for (const missing of ["CORAXIA_URL", "CORAXIA_CLIENT_ID", "CORAXIA_CLIENT_SECRET"]) {
    await expect(
      reviewRelease(testEnv({ [missing]: undefined }), id, "approved", "owner@example.test"),
    ).rejects.toThrow("not-configured");
  }
  expect(calls).toEqual([]);
});

test("the query carries the release's own attempt", async () => {
  const id = await seed({ runAttempt: 3 });
  const calls = stub();
  await reviewRelease(testEnv(), id, "approved", "owner@example.test");
  const [ask] = calls.filter(call => originOf(call.url) === CORAXIA);
  const url = new URL(ask.url);
  expect(url.pathname).toBe("/v1/approvals");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    repo: REPO,
    environment: "production",
    run_id: "42",
    run_attempt: "3",
  });
  expect(ask.headers).toMatchObject({ "CF-Access-Client-Id": CLIENT_ID, "CF-Access-Client-Secret": SECRET });
});

test("a release recorded without an attempt can't be approved, and nobody is called", async () => {
  const id = await seed({ runAttempt: null });
  const calls = stub();
  await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow(
    "release-attempt-unknown",
  );
  expect(calls).toEqual([]);
  expect((await row(id)).state).toBe("pending");
});

test("a decided release isn't approved again, and Coraxia isn't asked", async () => {
  const id = await seed();
  stub();
  await reviewRelease(testEnv(), id, "approved", "owner@example.test");
  const calls = stub();
  await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow("release-not-pending");
  expect(calls).toEqual([]);
});

test("two approvals at once tell GitHub once", async () => {
  const id = await seed();
  const calls = stub({ delayMs: 20 });
  const results = await Promise.allSettled([
    reviewRelease(testEnv(), id, "approved", "owner@example.test"),
    reviewRelease(testEnv(), id, "approved", "owner@example.test"),
    reviewRelease(testEnv(), id, "approved", "owner@example.test"),
  ]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  for (const failure of results.filter(result => result.status === "rejected")) {
    expect(/** @type {PromiseRejectedResult} */ (failure).reason.message).toBe("release-not-pending");
  }
  expect(protectionCalls(calls)).toHaveLength(1);
  expect((await row(id)).state).toBe("approved");
  expect(await audits()).toEqual(["release.approved"]);
});

test("a GitHub failure puts the release back to pending", async () => {
  const id = await seed();
  stub({ review: 500 });
  await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow("github-500");
  expect(await row(id)).toMatchObject({ state: "pending", decided_at: null, decided_by: null });
  expect(await audits()).toEqual([]);
  stub();
  expect((await reviewRelease(testEnv(), id, "approved", "owner@example.test")).state).toBe("approved");
});

test("a run GitHub no longer waits on is marked expired from the claim", async () => {
  for (const status of [404, 422]) {
    const id = await seed({ runId: 100 + status });
    stub({ review: status });
    await expect(reviewRelease(testEnv(), id, "approved", "owner@example.test")).rejects.toThrow("release-expired");
    expect(await row(id)).toMatchObject({ state: "expired", decided_by: "github" });
  }
  expect(await audits()).toEqual(["release.expired", "release.expired"]);
});

test("a GitHub App that isn't configured leaves the release pending", async () => {
  const id = await seed();
  stub();
  await expect(
    reviewRelease(testEnv({ GITHUB_APP_CLIENT_ID: undefined }), id, "approved", "owner@example.test"),
  ).rejects.toThrow("github-app-not-configured");
  expect((await row(id)).state).toBe("pending");
});

test("rejecting never asks Coraxia", async () => {
  const id = await seed();
  const calls = stub();
  const release = await reviewRelease(testEnv(), id, "rejected", "owner@example.test", "Not today");
  expect(release).toMatchObject({ state: "rejected", note: "Not today" });
  expect(calls.filter(call => originOf(call.url) === CORAXIA)).toEqual([]);
  expect(protectionCalls(calls)[0].body).toMatchObject({ state: "rejected", comment: "Rejected in Engage: Not today" });
});

test("an approval's note is ignored", async () => {
  const id = await seed();
  const calls = stub();
  const release = await reviewRelease(testEnv(), id, "approved", "owner@example.test", "Ship it");
  expect(release.note).toBeNull();
  expect(protectionCalls(calls)[0].body.comment).toBe("Approved in Coraxia");
});

test("no log line or response holds the client secret", async () => {
  const consoleCalls = /** @type {unknown[][]} */ ([]);
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    vi.spyOn(console, /** @type {"log"} */ (level)).mockImplementation((...args) => {
      consoleCalls.push(args);
    });
  }
  const seen = /** @type {string[]} */ ([]);
  for (const answer of ["throw", 403, 503, "not json", { approved: false, sha: null, expiresAt: null }, undefined]) {
    const id = await seed({ runId: Math.floor(Math.random() * 1e9) });
    stub({ answer });
    const outcome = await reviewRelease(testEnv(), id, "approved", "owner@example.test").catch(error => error);
    seen.push(outcome instanceof Error ? `${outcome.name} ${outcome.message}` : JSON.stringify(outcome));
  }
  const direct = await coraxiaApproval(
    testEnv(),
    /** @type {any} */ (await getRelease(env, await seed({ runId: 7 }))),
    async () => Response.json({ approved: false, sha: null, expiresAt: null }),
  );
  seen.push(JSON.stringify(direct));
  expect(JSON.stringify(consoleCalls)).not.toContain(SECRET);
  expect(seen.join("\n")).not.toContain(SECRET);
  const audit = JSON.stringify((await env.DB.prepare("SELECT * FROM audit_events").all()).results);
  expect(audit).not.toContain(SECRET);
  expect(JSON.stringify((await env.DB.prepare("SELECT * FROM releases").all()).results)).not.toContain(SECRET);
});

test("a stored secret or id with a trailing newline is sent trimmed", async () => {
  const id = await seed();
  const calls = stub();
  await reviewRelease(
    testEnv({ CORAXIA_CLIENT_ID: `${CLIENT_ID}\n`, CORAXIA_CLIENT_SECRET: `${SECRET}\n` }),
    id,
    "approved",
    "owner@example.test",
  );
  const [ask] = calls.filter(call => originOf(call.url) === CORAXIA);
  expect(ask.headers).toMatchObject({ "CF-Access-Client-Id": CLIENT_ID, "CF-Access-Client-Secret": SECRET });
});
