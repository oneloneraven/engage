import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { handleGithubWebhook } from "../src/github/webhook.js";
import { hmacHex } from "../src/lib/hmac.js";
import { DISCORD_URL, makeEnv } from "./helpers.js";

const SECRET = "webhook-secret";
const CALLBACK =
  "https://api.github.com/repos/oneloneraven/climbing-logbook/actions/runs/4242/deployment_protection_rule";

/** @param {Record<string, unknown>} [overrides] */
const payload = (overrides = {}) => ({
  action: "requested",
  environment: "production",
  deployment_callback_url: CALLBACK,
  deployment: { sha: "abc123", ref: "v1.14.0" },
  repository: { full_name: "oneloneraven/climbing-logbook" },
  installation: { id: 7 },
  ...overrides,
});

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

const appEnv = () => ({ GITHUB_APP_CLIENT_ID: "123", GITHUB_APP_PRIVATE_KEY: pem });

/**
 * Stubs GitHub (the App's tokens and the run) and Discord. `run` is the run's JSON, or a status for a failure.
 * @param {{ run: Record<string, unknown> | number }} options
 */
function stubRun({ run }) {
  /** @type {string[]} */
  const discord = [];
  fetchSpy.mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === DISCORD_URL) {
      discord.push(JSON.parse(String(init?.body)).content);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.endsWith("/repos/oneloneraven/climbing-logbook/actions/runs/4242"))
      return typeof run === "number" ? new Response("{}", { status: run }) : Response.json(run);
    return new Response("unexpected", { status: 599 });
  });
  return discord;
}

/** @param {unknown} body @param {{ signed?: boolean, env?: Record<string, unknown> }} [options] */
async function deliver(body, { signed = true, env: extra = {} } = {}) {
  const text = JSON.stringify(body);
  return handleGithubWebhook(
    new Request("https://engage-api.oneloneraven.com/v1/github/webhook", {
      method: "POST",
      body: text,
      headers: {
        "X-GitHub-Event": "deployment_protection_rule",
        "X-Hub-Signature-256": signed ? `sha256=${await hmacHex(SECRET, text)}` : "sha256=nope",
      },
    }),
    makeEnv({ GITHUB_WEBHOOK_SECRET: SECRET, ...extra }),
  );
}

const releases = async () =>
  (
    await env.DB.prepare(
      "SELECT id, repo, product, environment, sha, ref, run_id, run_attempt, promote_tag, installation_id, state FROM releases",
    ).all()
  ).results;

/** @type {import("vitest").MockInstance} */
let fetchSpy;

beforeEach(async () => {
  await env.DB.exec("DELETE FROM releases");
  clearInstallationTokens();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
});

afterEach(() => vi.restoreAllMocks());

test("a gated repository and environment become one pending release and one content-free ping", async () => {
  expect((await deliver(payload())).status).toBe(204);
  const [release] = await releases();
  expect(release).toMatchObject({
    repo: "oneloneraven/climbing-logbook",
    product: "cl",
    environment: "production",
    sha: "abc123",
    ref: "v1.14.0",
    run_id: 4242,
    run_attempt: null,
    installation_id: 7,
    state: "pending",
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const [url, init] = fetchSpy.mock.calls[0];
  expect(url).toBe(DISCORD_URL);
  expect(JSON.parse(String(init?.body)).content).toBe(
    `**Release waiting** · Climbing Logbook\nhttps://engage.oneloneraven.com/releases/${release.id}`,
  );
});

test("a redelivery stores nothing new and doesn't ping again", async () => {
  await deliver(payload());
  await deliver(payload());
  expect(await releases()).toHaveLength(1);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

test("an ungated repository or environment is acknowledged and ignored", async () => {
  for (const body of [
    payload({ repository: { full_name: "someone/else" } }),
    payload({ environment: "preview" }),
    payload({ repository: { full_name: "oneloneraven/deaftly" } }),
    payload({ action: "completed" }),
  ])
    expect((await deliver(body)).status).toBe(204);
  expect(await releases()).toEqual([]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("a gated request without a usable callback, commit or installation is a 400", async () => {
  for (const body of [
    payload({ deployment_callback_url: undefined }),
    payload({
      deployment_callback_url: "https://api.github.com/repos/a/b/actions/runs/abc/deployment_protection_rule",
    }),
    payload({ deployment_callback_url: "https://evil.example/repos/a/b/actions/runs/1/deployment_protection_rule" }),
    payload({ deployment: { ref: "v1" } }),
    payload({ installation: {} }),
  ])
    expect((await deliver(body)).status).toBe(400);
  expect(await releases()).toEqual([]);
});

test("an unsigned request is refused before anything is stored", async () => {
  expect((await deliver(payload(), { signed: false })).status).toBe(401);
  expect(await releases()).toEqual([]);
});

test("a protection-rule request records the run's attempt", async () => {
  const discord = stubRun({ run: { run_attempt: 2 } });
  expect((await deliver(payload(), { env: appEnv() })).status).toBe(204);
  const [release] = await releases();
  expect(release).toMatchObject({ run_id: 4242, run_attempt: 2, state: "pending" });
  expect(discord).toHaveLength(1);
});

test("a re-run's request moves the pending release to the new attempt", async () => {
  const discord = stubRun({ run: { run_attempt: 1 } });
  await deliver(payload(), { env: appEnv() });
  const [first] = await releases();
  expect(first).toMatchObject({ run_attempt: 1, sha: "abc123" });

  stubRun({ run: { run_attempt: 2 } });
  await deliver(payload({ deployment: { sha: "def456", ref: "v1.14.0" } }), { env: appEnv() });
  const rows = await releases();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: first.id, run_attempt: 2, sha: "def456", state: "pending" });
  expect(discord).toHaveLength(1);
});

test("a GitHub failure still records the release, with no attempt", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discord = stubRun({ run: 503 });
  expect((await deliver(payload(), { env: appEnv() })).status).toBe(204);
  const [release] = await releases();
  expect(release).toMatchObject({ run_attempt: null, state: "pending" });
  expect(discord).toHaveLength(1);
  const logged = warn.mock.calls.map(call => String(call[0])).join("\n");
  expect(logged).toContain("release.attempt-unknown");
  for (const secret of ["ghs_test", "PRIVATE KEY", "Bearer"]) expect(logged).not.toContain(secret);
});

test("a missing App configuration records the release with no attempt", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discord = stubRun({ run: { run_attempt: 1 } });
  await deliver(payload(), { env: { GITHUB_APP_CLIENT_ID: undefined, GITHUB_APP_PRIVATE_KEY: undefined } });
  expect((await releases())[0].run_attempt).toBeNull();
  expect(discord).toHaveLength(1);
  expect(warn.mock.calls.join("")).toContain("release.attempt-unknown");
});

test("a redelivery while GitHub is down doesn't erase the attempt already recorded", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stubRun({ run: { run_attempt: 3 } });
  await deliver(payload(), { env: appEnv() });
  clearInstallationTokens();
  stubRun({ run: 503 });
  await deliver(payload(), { env: appEnv() });
  expect((await releases())[0].run_attempt).toBe(3);
});

test("a run that reports no usable attempt is recorded with none", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stubRun({ run: /** @type {any} */ ({ run_attempt: "two" }) });
  await deliver(payload(), { env: appEnv() });
  expect((await releases())[0].run_attempt).toBeNull();
});

const PROMOTE_RUN = {
  run_attempt: 1,
  event: "workflow_dispatch",
  path: ".github/workflows/promote.yml",
  display_title: "Promote v1.2.3",
  head_branch: "v1.2.3",
};

test("a Promote run's request records the tag it promotes", async () => {
  stubRun({ run: PROMOTE_RUN });
  await deliver(payload(), { env: appEnv() });
  expect((await releases())[0]).toMatchObject({ run_attempt: 1, promote_tag: "v1.2.3" });
});

test("a run that isn't exactly a Promote of its own tag records no tag", async () => {
  stubRun({ run: { ...PROMOTE_RUN, head_branch: "main" } });
  await deliver(payload(), { env: appEnv() });
  expect((await releases())[0]).toMatchObject({ run_attempt: 1, promote_tag: null });
});

test("a redelivery while GitHub is down doesn't erase the promote tag", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stubRun({ run: PROMOTE_RUN });
  await deliver(payload(), { env: appEnv() });
  clearInstallationTokens();
  stubRun({ run: 503 });
  await deliver(payload(), { env: appEnv() });
  expect((await releases())[0].promote_tag).toBe("v1.2.3");
});
