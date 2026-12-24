import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { clearPlayTokens } from "../src/google/play.js";
import worker from "../src/worker.js";
import { alphaStateOf, refreshPlay } from "../src/signals/play.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-12-24T19:00:00.000Z");
const EMAIL = "reader@example.iam.gserviceaccount.com";

/** @type {string} */
let key;

beforeAll(async () => {
  const keys = /** @type {CryptoKeyPair} */ (
    await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )
  );
  const der = new Uint8Array(/** @type {ArrayBuffer} */ (await crypto.subtle.exportKey("pkcs8", keys.privateKey)));
  key = JSON.stringify({
    client_email: EMAIL,
    private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`,
  });
});

const playEnv = (overrides = {}) => makeEnv({ GOOGLE_PLAY_READ_KEY: key, ...overrides });

/** @param {string} state @param {number} versionCode */
const release = (state, versionCode) => ({
  releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state}`,
  activeArtifacts: [{ versionCode }],
});

/** @param {{ alpha?: () => Response, production?: () => Response, token?: () => Response }} answers */
function stubGoogle({
  alpha = () => Response.json({ releases: [release("IN_REVIEW", 1033013), release("PUBLISHED", 1033010)] }),
  production = () => new Response(""),
  token = () => Response.json({ access_token: "ya29.test", expires_in: 3600 }),
} = {}) {
  /** @type {{ method: string, url: string, auth: string | null }[]} */
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, auth: new Headers(init?.headers).get("Authorization") });
    if (url === "https://oauth2.googleapis.com/token") return token();
    if (url.endsWith("/applications/com.oneloneraven.deaftly/tracks/alpha/releases")) return alpha();
    if (url.endsWith("/applications/com.oneloneraven.deaftly/tracks/production/releases")) return production();
    return new Response("unexpected", { status: 599 });
  });
  return calls;
}

const row = () => baseEnv.DB.prepare("SELECT * FROM play_versions").first();

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM play_versions");
  clearPlayTokens();
});
afterEach(() => vi.restoreAllMocks());

test("Google Play is read every 15 minutes, not with the five-minute checks", async () => {
  const calls = stubGoogle();
  /** @param {string} cron */
  const run = async cron => {
    /** @type {Promise<unknown>[]} */
    const jobs = [];
    await worker.scheduled({ scheduledTime: NOW.getTime(), cron }, playEnv(), { waitUntil: job => jobs.push(job) });
    await Promise.allSettled(jobs);
    return calls.filter(call => call.url.includes("androidpublisher")).length;
  };
  expect(await run("*/5 * * * *")).toBe(0);
  expect(await run("*/15 * * * *")).toBe(2);
});

describe("refreshPlay", () => {
  test("stores the newest version in each state, only ever reading, and copes with an empty track", async () => {
    const calls = stubGoogle();
    await refreshPlay(playEnv(), NOW);
    expect(await row()).toEqual({
      product: "deaftly",
      part: "app",
      alpha_published: "v1.33.10",
      alpha_review: "v1.33.13",
      alpha_rejected: null,
      production_published: null,
      checked_at: NOW.toISOString(),
      read_error: null,
    });
    const reads = calls.filter(call => call.url.includes("androidpublisher"));
    expect(reads).toHaveLength(2);
    expect(reads.every(call => call.method === "GET" && call.auth === "Bearer ya29.test")).toBe(true);
  });

  test("a version that leaves review doesn't linger", async () => {
    stubGoogle();
    await refreshPlay(playEnv(), NOW);
    stubGoogle({ alpha: () => Response.json({ releases: [release("PUBLISHED", 1033013)] }) });
    await refreshPlay(playEnv(), NOW);
    expect(await row()).toMatchObject({ alpha_published: "v1.33.13", alpha_review: null });
  });

  test.each([
    ["Google refuses the read", { alpha: () => new Response("{}", { status: 403 }) }, "google-403"],
    ["Google refuses the key", { token: () => new Response("{}", { status: 400 }) }, "google-400"],
  ])("when %s, the last read stays and the log has no detail from Google", async (_, answers, errorName) => {
    stubGoogle();
    await refreshPlay(playEnv(), NOW);
    clearPlayTokens();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubGoogle(answers);
    await refreshPlay(playEnv(), new Date(NOW.getTime() + 60_000));
    expect(await row()).toMatchObject({
      alpha_published: "v1.33.10",
      checked_at: NOW.toISOString(),
      read_error: errorName,
    });
    expect(JSON.stringify(warn.mock.calls)).toContain(errorName);
  });

  const SECRET = "Project 12345 for reader@example.com";
  test.each([
    [
      { status: "PERMISSION_DENIED", message: SECRET, details: [{ "@type": "x" }, { reason: "SERVICE_DISABLED" }] },
      "google-403-service-disabled",
    ],
    [{ status: "PERMISSION_DENIED", errors: [{ reason: "rateLimitExceeded" }] }, "google-403-rate-limit-exceeded"],
    [{ status: "PERMISSION_DENIED", message: SECRET }, "google-403-permission-denied"],
    ["invalid_grant", "google-403-invalid-grant"],
    [{ status: SECRET, message: SECRET }, "google-403"],
  ])("a refusal is logged with Google's code and none of its text: %j", async (error, errorName) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    stubGoogle({ alpha: () => Response.json({ error }, { status: 403 }) });
    await refreshPlay(playEnv(), NOW);
    expect(JSON.stringify(warn.mock.calls)).toContain(`${errorName}\\"`);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("12345");
  });

  test("a malformed key is logged without its contents, and no key means no reads", async () => {
    const calls = stubGoogle();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await refreshPlay(playEnv({ GOOGLE_PLAY_READ_KEY: "not-json-secret" }), NOW);
    expect(JSON.stringify(warn.mock.calls)).toContain("google-key-invalid");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("not-json-secret");
    await refreshPlay(playEnv({ GOOGLE_PLAY_READ_KEY: undefined }), NOW);
    expect(calls).toEqual([]);
    expect(await row()).toBeNull();
  });
});

describe("alphaStateOf", () => {
  const stored = (/** @type {Record<string, string>} */ rest) => ({ checked_at: NOW.toISOString(), ...rest });

  test.each([
    ["testers have it", { alpha_published: "v1.10.0" }, "released", "v1.10.0"],
    ["testers have a newer one", { alpha_published: "v1.11.0" }, "released", "v1.11.0"],
    [
      "production gave it to them",
      { alpha_published: "v1.9.0", production_published: "v1.10.0" },
      "released",
      "v1.10.0",
    ],
    ["it's in review", { alpha_published: "v1.9.0", alpha_review: "v1.10.0" }, "in-review", "v1.9.0"],
    ["an earlier one is in review", { alpha_review: "v1.9.0" }, "in-review", null],
    ["it was rejected", { alpha_published: "v1.9.0", alpha_rejected: "v1.10.0" }, "rejected", "v1.9.0"],
    ["an earlier one was rejected", { alpha_rejected: "v1.9.0" }, "none", null],
    ["nothing is on Google Play", {}, "none", null],
  ])("%s", (_, versions, status, testers) => {
    expect(alphaStateOf(stored(versions), "v1.10.0", NOW)).toMatchObject({ status, testers });
  });

  test("nothing read, or nothing for over an hour, is unknown", () => {
    const old = { alpha_published: "v1.10.0", checked_at: new Date(NOW.getTime() - 61 * 60_000).toISOString() };
    for (const row of [null, old])
      expect(alphaStateOf(row, "v1.10.0", NOW)).toEqual({ status: "unknown", testers: null, review: null });
  });
});
