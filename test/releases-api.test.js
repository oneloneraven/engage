import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { createRelease, decideRelease } from "../src/releases/store.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv } from "./helpers.js";

const HOST = "https://localhost";
const REPO = "oneloneraven/climbing-logbook";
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
    CORAXIA_URL: "https://coraxia.example.test",
    CORAXIA_CLIENT_ID: "client.access",
    CORAXIA_CLIENT_SECRET: "client-secret",
  });

/** @param {string} method @param {string} path @param {unknown} [body] @param {Record<string, unknown>} [overrides] */
async function call(method, path, body, overrides = {}) {
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request(`${HOST}${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { ...adminEnv(), ...overrides },
    ctx,
  );
  await ctx.settled();
  return response;
}

const PASSED_RUNS = [
  {
    status: "completed",
    conclusion: "success",
    details_url: `https://github.com/${REPO}/actions/runs/40/job/1`,
    check_suite: { id: 400 },
  },
  {
    status: "waiting",
    conclusion: null,
    details_url: `https://github.com/${REPO}/actions/runs/42/job/2`,
    check_suite: { id: 420 },
  },
];
const WORKFLOW_RUNS = [
  { check_suite_id: 400, path: ".github/workflows/ci.yml" },
  { check_suite_id: 420, path: ".github/workflows/deploy.yml" },
];

/** @param {{ review?: number, coraxia?: unknown, checkRuns?: unknown[], workflowRuns?: unknown[], infraCommits?: string[], workflowCommits?: string[], run?: Record<string, unknown> }} [options] */
function stubGithub({
  review = 204,
  coraxia = { approved: true, sha: "new-sha", expiresAt: "2026-11-28T12:00:00Z" },
  checkRuns = PASSED_RUNS,
  workflowRuns = WORKFLOW_RUNS,
  infraCommits = ["c4", "c0"],
  workflowCommits = ["c5", "c4"],
  run = { name: "Deploy", event: "push", display_title: "Deploy", workflow_id: 9 },
} = {}) {
  /** @type {{ method: string, url: string, body: any }[]} */
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (new URL(url).origin === "https://coraxia.example.test") {
      return typeof coraxia === "number" ? new Response("{}", { status: coraxia }) : Response.json(coraxia);
    }
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.endsWith("/deployment_protection_rule")) return new Response(null, { status: review });
    if (url.includes("/compare/"))
      return Response.json({
        commits: [
          { sha: "c1", commit: { message: "Fix the blank map (#1741)\n\nBody" } },
          { sha: "c2", commit: { message: "Merge branch 'main'" } },
          { sha: "c3", commit: { message: "Bump vite (#1742)" } },
          { sha: "c4", commit: { message: "Raise the rate limit (#1743)" } },
          { sha: "c5", commit: { message: "Pin the plan step (#1744)" } },
        ],
      });
    if (url.includes("/commits?")) {
      const query = new URL(url).searchParams;
      if (query.get("sha") !== "new-sha") return new Response("unexpected", { status: 599 });
      const touched = query.get("path") === "infra" ? infraCommits : workflowCommits;
      return Response.json(touched.map(sha => ({ sha })));
    }
    if (url.includes("/check-runs")) return Response.json({ check_runs: checkRuns });
    if (url.includes("/actions/runs?head_sha=")) return Response.json({ workflow_runs: workflowRuns });
    if (url.endsWith("/actions/workflows/9")) return Response.json({ id: 9, name: "Deploy" });
    if (/\/actions\/runs\/\d+$/.test(url))
      return Response.json({ html_url: `https://github.com/${REPO}/actions/runs/42`, ...run });
    return new Response("unexpected", { status: 599 });
  });
  return calls;
}

/** @param {Partial<Parameters<typeof createRelease>[1]>} [fields] */
const seed = async (fields = {}) =>
  (
    await createRelease(baseEnv, {
      repo: REPO,
      product: "cl",
      environment: "production",
      sha: "new-sha",
      ref: "v1.14.0",
      runId: 42,
      runAttempt: 1,
      callbackUrl: `https://api.github.com/repos/${REPO}/actions/runs/42/deployment_protection_rule`,
      installationId: 7,
      ...fields,
    })
  ).id;

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM releases");
  clearInstallationTokens();
});
afterEach(() => vi.restoreAllMocks());

describe("reading releases", () => {
  test("lists releases, filters by state, refuses an unknown state, and counts those waiting", async () => {
    await seed();
    const listed = await (await call("GET", "/api/releases?state=pending")).json();
    expect(listed.releases).toHaveLength(1);
    expect(listed.releases[0]).toMatchObject({ repo: REPO, productName: "Climbing Logbook", state: "pending" });
    expect((await (await call("GET", "/api/releases?state=approved")).json()).releases).toEqual([]);
    expect((await call("GET", "/api/releases?state=bogus")).status).toBe(400);
    const counts = await (await call("GET", "/api/counts")).json();
    expect(counts.releasesWaiting).toBe(1);
    expect(counts.byProduct.cl.releasesWaiting).toBe(1);
    expect(counts.byProduct.deaftly.releasesWaiting).toBe(0);
  });

  test("filters by product, and each product's latest release out is in the counts", async () => {
    const out = await seed({ runId: 40, ref: "v1.13.0" });
    await decideRelease(makeEnv(), out, "approved", "owner@example.com", null);
    await seed({ runId: 41, ref: "v1.14.0" });
    await baseEnv.DB.exec("UPDATE releases SET created_at = '2026-11-01T00:00:00.000Z' WHERE run_id = 40");
    await createRelease(makeEnv(), {
      repo: "oneloneraven/deaftly",
      product: "deaftly",
      environment: "release",
      sha: "d-sha",
      ref: "v2.0.0",
      runId: 50,
      callbackUrl: "https://api.github.com/repos/oneloneraven/deaftly/actions/runs/50/deployment_protection_rule",
      installationId: 7,
    });
    const cl = (await (await call("GET", "/api/releases?product=cl")).json()).releases;
    expect(cl.map((/** @type {any} */ r) => r.ref)).toEqual(["v1.14.0", "v1.13.0"]);
    const waiting = (await (await call("GET", "/api/releases?product=deaftly&state=pending")).json()).releases;
    expect(waiting.map((/** @type {any} */ r) => r.ref)).toEqual(["v2.0.0"]);
    const { byProduct } = await (await call("GET", "/api/counts")).json();
    expect(byProduct.cl.latestRelease).toMatchObject({ id: out, ref: "v1.13.0", environment: "production" });
    expect(byProduct.deaftly.latestRelease).toBeNull();
  });

  test("each part's latest release comes from its own repositories", async () => {
    /** @param {string} repo @param {string} ref @param {number} runId */
    const release = async (repo, ref, runId) => {
      const { id } = await createRelease(makeEnv(), {
        repo,
        product: "deaftly",
        environment: repo === "oneloneraven/deaftly" ? "release" : "production",
        sha: `sha-${runId}`,
        ref,
        runId,
        callbackUrl: `https://api.github.com/repos/${repo}/actions/runs/${runId}/deployment_protection_rule`,
        installationId: 7,
      });
      await decideRelease(makeEnv(), id, "approved", "owner@example.com", null);
      return id;
    };
    const app = await release("oneloneraven/deaftly", "v1.16.4", 60);
    const site = await release("oneloneraven/deaftly-website", "v0.13.4", 61);
    const { byProduct } = await (await call("GET", "/api/counts")).json();
    const parts = byProduct.deaftly.signals.parts;
    expect(parts.map((/** @type {any} */ p) => [p.id, p.latestRelease?.id])).toEqual([
      ["app", app],
      ["website", site],
    ]);
    expect(byProduct.deaftly.latestRelease.id).toBe(site);
  });

  test("a release's detail lists the PRs since the last one out to that environment, and its checks", async () => {
    const earlier = await seed({ sha: "old-sha", runId: 41 });
    await decideRelease(baseEnv, earlier, "approved", "owner@example.test");
    const id = await seed();
    const calls = stubGithub();
    const detail = await (await call("GET", `/api/releases/${id}`)).json();
    expect(detail.pulls).toEqual([
      { number: 1741, title: "Fix the blank map", url: `https://github.com/${REPO}/pull/1741` },
      { number: 1742, title: "Bump vite", url: `https://github.com/${REPO}/pull/1742` },
      { number: 1743, title: "Raise the rate limit", url: `https://github.com/${REPO}/pull/1743` },
      { number: 1744, title: "Pin the plan step", url: `https://github.com/${REPO}/pull/1744` },
    ]);
    expect(detail.checks).toEqual({ conclusion: "success", url: `https://github.com/${REPO}/actions/runs/42` });
    expect(detail.redeploy).toBe(false);
    expect(calls.some(c => c.url.endsWith(`/repos/${REPO}/compare/old-sha...new-sha`))).toBe(true);
  });

  test("an infrastructure approval lists only the PRs that changed infra or its workflow", async () => {
    const earlier = await seed({ sha: "old-sha", runId: 41, environment: "infra" });
    await decideRelease(baseEnv, earlier, "approved", "owner@example.test");
    const id = await seed({ environment: "infra" });
    stubGithub();
    const { pulls } = await (await call("GET", `/api/releases/${id}`)).json();
    expect(pulls.map((/** @type {any} */ pull) => pull.number)).toEqual([1743, 1744]);
    vi.restoreAllMocks();
    stubGithub({ infraCommits: ["c0"], workflowCommits: [] });
    expect((await (await call("GET", `/api/releases/${id}`)).json()).pulls).toEqual([]);
  });

  test("a redeploy of a commit already out has no PRs going out, and gives the reason its run was started with", async () => {
    const earlier = await seed({ sha: "old-sha", runId: 40 });
    await decideRelease(baseEnv, earlier, "approved", "owner@example.test");
    const first = await seed({ runId: 41 });
    await decideRelease(baseEnv, first, "approved", "owner@example.test");
    const id = await seed();
    const calls = stubGithub({
      run: { name: "Deaftly v1.6.1", event: "workflow_dispatch", display_title: "Deaftly v1.6.1", workflow_id: 9 },
    });
    const detail = await (await call("GET", `/api/releases/${id}`)).json();
    expect(detail.pulls).toEqual([]);
    expect(detail.redeploy).toBe(true);
    expect(detail.reason).toBe("Deaftly v1.6.1");
    expect(calls.some(c => c.url.includes("/compare/"))).toBe(false);
    expect((await (await call("GET", `/api/releases/${first}`)).json()).redeploy).toBe(false);
  });

  test("a run started by hand without a title, or by a tag, gives no reason", async () => {
    const id = await seed();
    stubGithub({ run: { name: "Deploy", event: "workflow_dispatch", display_title: "Deploy", workflow_id: 9 } });
    expect((await (await call("GET", `/api/releases/${id}`)).json()).reason).toBeNull();
    vi.restoreAllMocks();
    stubGithub();
    expect((await (await call("GET", `/api/releases/${id}`)).json()).reason).toBeNull();
  });

  test("a failed Dependabot update job on the commit doesn't fail the release's checks", async () => {
    const id = await seed();
    stubGithub({
      checkRuns: [
        ...PASSED_RUNS,
        {
          status: "completed",
          conclusion: "failure",
          details_url: `https://github.com/${REPO}/actions/runs/30/job/3`,
          check_suite: { id: 300 },
        },
      ],
      workflowRuns: [...WORKFLOW_RUNS, { check_suite_id: 300, path: "dynamic/dependabot/dependabot-updates" }],
    });
    const detail = await (await call("GET", `/api/releases/${id}`)).json();
    expect(detail.checks).toEqual({ conclusion: "success", url: `https://github.com/${REPO}/actions/runs/42` });
  });

  test("a failed check, including a dynamic CodeQL one, fails the release and links to the failure", async () => {
    const id = await seed();
    const failed = `https://github.com/${REPO}/actions/runs/31/job/4`;
    stubGithub({
      checkRuns: [
        ...PASSED_RUNS,
        { status: "completed", conclusion: "failure", details_url: failed, check_suite: { id: 310 } },
      ],
      workflowRuns: [...WORKFLOW_RUNS, { check_suite_id: 310, path: "dynamic/github-code-scanning/codeql" }],
    });
    const detail = await (await call("GET", `/api/releases/${id}`)).json();
    expect(detail.checks).toEqual({ conclusion: "failure", url: failed });
  });

  test("with no earlier release there are no PRs, and GitHub being down degrades to unknown checks", async () => {
    const id = await seed();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 503 }));
    const detail = await (await call("GET", `/api/releases/${id}`)).json();
    expect(detail).toMatchObject({ pulls: [], checks: { conclusion: "unknown", url: null } });
    expect((await call("GET", "/api/releases/nope")).status).toBe(404);
  });
});

describe("the link to Coraxia", () => {
  test("a listed waiting release carries its link too, and one with no attempt carries null", async () => {
    const id = await seed({ runAttempt: 3 });
    const listed = (await (await call("GET", "/api/releases?state=pending")).json()).releases;
    expect(new URL(listed[0].approveUrl).searchParams.get("release")).toBe(id);
    await baseEnv.DB.exec("UPDATE releases SET run_attempt = NULL");
    expect((await (await call("GET", "/api/releases?state=pending")).json()).releases[0].approveUrl).toBeNull();
  });

  test("a waiting release with an attempt links to Coraxia's page for exactly its run and attempt", async () => {
    const id = await seed({ runAttempt: 3 });
    stubGithub();
    const { approveUrl } = await (await call("GET", `/api/releases/${id}`)).json();
    const url = new URL(approveUrl);
    expect(url.origin + url.pathname).toBe("https://coraxia.example.test/approve");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      repo: REPO,
      environment: "production",
      run_id: "42",
      run_attempt: "3",
      release: id,
    });
  });

  test("a release with no attempt, no Coraxia address, or no longer waiting has no link", async () => {
    stubGithub();
    const unknown = await seed({ runAttempt: null });
    expect((await (await call("GET", `/api/releases/${unknown}`)).json()).approveUrl).toBeNull();
    const waiting = await seed({ runId: 43, runAttempt: 1 });
    expect(
      (await (await call("GET", `/api/releases/${waiting}`, undefined, { CORAXIA_URL: undefined })).json()).approveUrl,
    ).toBeNull();
    expect(
      (await (await call("GET", `/api/releases/${waiting}`, undefined, { CORAXIA_URL: "not a url" })).json())
        .approveUrl,
    ).toBeNull();
    await decideRelease(baseEnv, waiting, "rejected", "owner@example.test");
    expect((await (await call("GET", `/api/releases/${waiting}`)).json()).approveUrl).toBeNull();
  });
});

describe("deciding", () => {
  test("approve asks Coraxia, tells GitHub, and records the decision, ignoring any note", async () => {
    const id = await seed();
    const calls = stubGithub();
    const response = await call("POST", `/api/releases/${id}/approve`, { note: "Ship it" });
    expect(response.status).toBe(200);
    expect((await response.json()).release).toMatchObject({ state: "approved", note: null });
    const review = calls.find(c => c.url.endsWith("/deployment_protection_rule"));
    expect(review).toEqual({
      method: "POST",
      url: `https://api.github.com/repos/${REPO}/actions/runs/42/deployment_protection_rule`,
      body: { environment_name: "production", state: "approved", comment: "Approved in Coraxia" },
    });
  });

  test("reject sends rejected, and a decided release can't be decided again", async () => {
    const id = await seed();
    const calls = stubGithub();
    expect((await call("POST", `/api/releases/${id}/reject`, {})).status).toBe(200);
    expect(calls.find(c => c.url.endsWith("/deployment_protection_rule"))?.body).toMatchObject({
      state: "rejected",
      comment: "Rejected in Engage",
    });
    const again = await call("POST", `/api/releases/${id}/approve`, {});
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "release-not-pending" });
  });

  test("a run GitHub no longer waits on is marked expired", async () => {
    const id = await seed();
    stubGithub({ review: 422 });
    const response = await call("POST", `/api/releases/${id}/approve`, {});
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "release-expired" });
    const [row] = (await baseEnv.DB.prepare("SELECT state FROM releases WHERE id = ?").bind(id).all()).results;
    expect(row.state).toBe("expired");
  });

  test("an approval Coraxia doesn't hold, or holds for another commit, is a 409 with a stable code", async () => {
    const id = await seed();
    stubGithub({ coraxia: { approved: false, sha: null, expiresAt: null } });
    const none = await call("POST", `/api/releases/${id}/approve`, {});
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "release-not-approved-in-coraxia" });
    stubGithub({ coraxia: { approved: true, sha: "other", expiresAt: "2026-11-28T12:00:00Z" } });
    const other = await call("POST", `/api/releases/${id}/approve`, {});
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ error: "release-approval-mismatch" });
  });

  test("a release recorded without an attempt is a 409", async () => {
    const id = await seed({ runAttempt: null });
    stubGithub();
    const response = await call("POST", `/api/releases/${id}/approve`, {});
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "release-attempt-unknown" });
  });

  test("Coraxia being unavailable is a 502, and the release stays pending", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = await seed();
    const calls = stubGithub({ coraxia: 503 });
    const response = await call("POST", `/api/releases/${id}/approve`, {});
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "coraxia-unavailable" });
    expect(calls.some(c => c.url.endsWith("/deployment_protection_rule"))).toBe(false);
    const [row] = (await baseEnv.DB.prepare("SELECT state FROM releases WHERE id = ?").bind(id).all()).results;
    expect(row.state).toBe("pending");
  });

  test("reject keeps its note and never asks Coraxia", async () => {
    const id = await seed();
    const calls = stubGithub();
    const response = await call("POST", `/api/releases/${id}/reject`, { note: "Not today" });
    expect(response.status).toBe(200);
    expect((await response.json()).release).toMatchObject({ state: "rejected", note: "Not today" });
    expect(calls.some(c => new URL(c.url).origin === "https://coraxia.example.test")).toBe(false);
  });

  test("a note over 1,000 characters is refused, and so is any other field", async () => {
    const id = await seed();
    stubGithub();
    expect((await call("POST", `/api/releases/${id}/approve`, { note: "x".repeat(1001) })).status).toBe(400);
    expect((await call("POST", `/api/releases/${id}/approve`, { state: "approved" })).status).toBe(400);
  });
});
