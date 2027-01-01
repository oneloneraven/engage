import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { refreshOutcomes } from "../src/releases/outcome.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv } from "./helpers.js";

const REPO = "oneloneraven/climbing-logbook";
const MINUTE_MS = 60_000;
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

const adminEnv = () =>
  makeEnv({
    APP_ENV: "e2e",
    ADMIN_HOST: "localhost",
    ADMIN_ACCESS_CHECK: "off",
    ASSETS: { fetch: async () => new Response("asset") },
    GITHUB_APP_CLIENT_ID: "123",
    GITHUB_APP_PRIVATE_KEY: pem,
  });

/** @param {string} method @param {string} path @returns {Promise<any>} */
async function call(method, path) {
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request(`https://localhost${path}`, {
      method,
      ...(method === "POST" && { headers: { "Content-Type": "application/json" }, body: "{}" }),
    }),
    adminEnv(),
    ctx,
  );
  await ctx.settled();
  return { status: response.status, body: await response.json() };
}

/** Stubs GitHub's answer for each run id: a run, or an HTTP status for a failure. @param {Record<number, Record<string, unknown> | number>} runs */
function stubRuns(runs) {
  /** @type {string[]} */
  const asked = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    const run = /\/actions\/runs\/(\d+)(?:\/attempts\/\d+)?$/.exec(url);
    if (!run) return new Response("unexpected", { status: 599 });
    asked.push(new URL(url).pathname);
    const answer = runs[Number(run[1])];
    return typeof answer === "number" ? new Response("{}", { status: answer }) : Response.json(answer);
  });
  return asked;
}

/** @param {string} id @param {{ state?: string, minutesAgo?: number, environment?: string, alphaTag?: string | null, runId?: number, attempt?: number | null, outcome?: string | null }} [fields] */
async function seed(
  id,
  {
    state = "approved",
    minutesAgo = 5,
    environment = "production",
    alphaTag = null,
    runId = 42,
    attempt = 1,
    outcome = null,
  } = {},
) {
  const at = new Date(Date.now() - minutesAgo * MINUTE_MS).toISOString();
  await baseEnv.DB.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, ref, run_id, run_attempt, alpha_tag, callback_url, installation_id, state, created_at, decided_at, outcome)
     VALUES (?, ?, 'cl', ?, 'abc1234', ?, ?, ?, ?, 'https://api.github.com/x', 7, ?, ?, ?, ?)`,
  )
    .bind(id, REPO, environment, id, runId, attempt, alphaTag, state, at, state === "pending" ? null : at, outcome)
    .run();
}

const active = async () =>
  (await call("GET", "/api/releases?state=active")).body.releases.map((/** @type {any} */ r) => r.id).sort();
const counted = async () => (await call("GET", "/api/counts")).body.byProduct.cl;

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM releases");
  clearInstallationTokens();
});
afterEach(() => vi.restoreAllMocks());

describe("how far a release has got", () => {
  test.each([
    ["queued", null, "approved"],
    ["waiting", null, "approved"],
    ["in_progress", null, "deploying"],
  ])("a run that is %s is %s%s", async (status, conclusion, step) => {
    await seed("r1");
    const asked = stubRuns({ 42: { status, conclusion } });
    const { body } = await call("GET", "/api/releases/r1/progress");
    expect(body).toMatchObject({ step, release: { outcome: null, endedAt: null } });
    expect(asked).toEqual([`/repos/${REPO}/actions/runs/42/attempts/1`]);
  });

  test.each([
    ["success", "live"],
    ["failure", "failed"],
    ["cancelled", "failed"],
    ["timed_out", "failed"],
  ])(
    "a run that ended in %s is %s, recorded with when it ended, and not asked about again",
    async (conclusion, step) => {
      await seed("r1");
      const asked = stubRuns({ 42: { status: "completed", conclusion, updated_at: "2027-01-01T10:00:00Z" } });
      const { body } = await call("GET", "/api/releases/r1/progress");
      expect(body).toMatchObject({ step, release: { outcome: step, endedAt: "2027-01-01T10:00:00Z" } });
      expect((await call("GET", "/api/releases/r1/progress")).body.step).toBe(step);
      expect(asked).toHaveLength(1);
    },
  );

  test("reads the run itself when the attempt isn't known", async () => {
    await seed("r1", { attempt: null });
    const asked = stubRuns({ 42: { status: "in_progress" } });
    await call("GET", "/api/releases/r1/progress");
    expect(asked).toEqual([`/repos/${REPO}/actions/runs/42`]);
  });

  test("a run GitHub can't be asked about counts as approved, and nothing is recorded", async () => {
    await seed("r1");
    stubRuns({ 42: 500 });
    expect((await call("GET", "/api/releases/r1/progress")).body).toMatchObject({
      step: "approved",
      release: { outcome: null },
    });
  });

  test("a release still waiting has no step and asks GitHub nothing, and an unknown one isn't found", async () => {
    await seed("r1", { state: "pending" });
    const asked = stubRuns({});
    expect((await call("GET", "/api/releases/r1/progress")).body.step).toBeNull();
    expect(asked).toEqual([]);
    expect((await call("GET", "/api/releases/none/progress")).status).toBe(404);
  });
});

describe("the five-minute job", () => {
  test("records every finished run with no page open, past one GitHub can't be asked about", async () => {
    await seed("unread", { runId: 1, minutesAgo: 9 });
    await seed("out", { runId: 2, minutesAgo: 8 });
    await seed("broken", { runId: 3, minutesAgo: 7 });
    await seed("going", { runId: 4, minutesAgo: 6 });
    await seed("waiting", { runId: 5, state: "pending" });
    const asked = stubRuns({
      1: 404,
      2: { status: "completed", conclusion: "success", updated_at: "2027-01-01T10:00:00Z" },
      3: { status: "completed", conclusion: "failure", updated_at: "2027-01-01T10:01:00Z" },
      4: { status: "in_progress" },
    });
    await refreshOutcomes(adminEnv(), new Date());
    expect(asked).toHaveLength(4);
    const { results } = await baseEnv.DB.prepare("SELECT id, outcome FROM releases ORDER BY id").all();
    expect(results).toEqual([
      { id: "broken", outcome: "failed" },
      { id: "going", outcome: null },
      { id: "out", outcome: "live" },
      { id: "unread", outcome: null },
      { id: "waiting", outcome: null },
    ]);
  });

  test("gives up on a run that never ends after a week", async () => {
    await seed("old", { minutesAgo: 8 * 24 * 60 });
    const asked = stubRuns({});
    await refreshOutcomes(adminEnv(), new Date());
    expect(asked).toEqual([]);
    expect(await active()).toEqual([]);
  });
});

describe("what needs the owner", () => {
  test("waiting, going out and failed are active, and only waiting and failed are counted", async () => {
    await seed("waiting", { state: "pending" });
    await seed("going");
    await seed("failed", { outcome: "failed" });
    await seed("out", { outcome: "live", minutesAgo: 60 });
    await seed("rejected", { state: "rejected" });
    expect(await active()).toEqual(["failed", "going", "waiting"]);
    expect(await counted()).toMatchObject({ releasesWaiting: 1, releasesFailed: 1 });
  });

  test("a later live release to the same place settles a failed one, and nothing else does", async () => {
    await seed("failed", { outcome: "failed", minutesAgo: 30 });
    await seed("before", { outcome: "live", minutesAgo: 40 });
    await seed("infra", { outcome: "live", environment: "infra" });
    await seed("alpha", { outcome: "live", alphaTag: "v1" });
    await seed("still-going");
    expect(await active()).toEqual(["failed", "still-going"]);
    await seed("after", { outcome: "live", minutesAgo: 20 });
    expect(await active()).toEqual(["still-going"]);
    expect((await counted()).releasesFailed).toBe(0);
  });

  test("dismissing a failed release hides it once, and is audited", async () => {
    await seed("failed", { outcome: "failed" });
    await seed("out", { outcome: "live", minutesAgo: 60 });
    expect((await call("POST", "/api/releases/failed/dismiss")).status).toBe(200);
    expect(await active()).toEqual([]);
    expect((await call("GET", "/api/releases?product=cl")).body.releases).toHaveLength(2);
    expect((await call("POST", "/api/releases/failed/dismiss")).status).toBe(409);
    expect((await call("POST", "/api/releases/out/dismiss")).status).toBe(409);
    const { results } = await baseEnv.DB.prepare(
      "SELECT target_id FROM audit_events WHERE action = 'release.dismissed'",
    ).all();
    expect(results).toEqual([{ target_id: "failed" }]);
  });
});
