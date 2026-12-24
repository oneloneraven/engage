import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { clearInstallationTokens, promoteToken } from "../src/github/app.js";
import { promotedTags } from "../src/releases/promote.js";
import { createRelease } from "../src/releases/store.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv, withoutReleaseSource } from "./helpers.js";

const HOST = "https://localhost";
const REPO = "oneloneraven/deaftly";
const PATH = "/api/products/deaftly/parts/app/promote";
const NOW = new Date().toISOString();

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

/** @param {Record<string, unknown>} [overrides] */
const adminEnv = (overrides = {}) =>
  makeEnv({
    APP_ENV: "e2e",
    ADMIN_HOST: "localhost",
    ADMIN_ACCESS_CHECK: "off",
    ASSETS: { fetch: async () => new Response("asset") },
    PROMOTE_APP_CLIENT_ID: "Iv23promote",
    PROMOTE_APP_PRIVATE_KEY: pem,
    CORAXIA_URL: "https://coraxia.example",
    ...overrides,
  });

/** @param {Record<string, unknown>} [env] */
async function post(path = PATH, env = adminEnv(), body = undefined) {
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request(`${HOST}${path}`, {
      method: "POST",
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
    env,
    ctx,
  );
  await ctx.settled();
  return response;
}

/** @param {string | null} version @param {string} [checkedAt] */
const testersHave = (version, checkedAt = new Date().toISOString()) =>
  baseEnv.DB.prepare(
    "INSERT OR REPLACE INTO play_versions (product, part, alpha_published, checked_at) VALUES ('deaftly', 'app', ?, ?)",
  )
    .bind(version, checkedAt)
    .run();

/** @param {string} environment @param {string} version */
const deployed = (environment, version) =>
  baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES ('deaftly', 'app', ?, ?, ?, ?)",
  )
    .bind(environment, version, NOW, NOW)
    .run();

/** @param {{ installation?: number, dispatch?: number }} [status] */
function stubGithub({ installation = 200, dispatch = 204 } = {}) {
  /** @type {{ method: string, url: string, auth: string | null, body: any }[]} */
  const calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({
      method: init?.method ?? "GET",
      url,
      auth: new Headers(init?.headers).get("Authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (url.endsWith(`/repos/${REPO}/installation`))
      return installation === 200 ? Response.json({ id: 77 }) : new Response("{}", { status: installation });
    if (url.endsWith("/app/installations/77/access_tokens"))
      return Response.json({ token: "ghs_promote", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (/\/actions\/workflows\/promote(-alpha)?\.yml\/dispatches$/.test(url))
      return new Response(dispatch === 204 ? null : "{}", { status: dispatch });
    return new Response("unexpected", { status: 599 });
  });
  return calls;
}

const audits = async () =>
  (await baseEnv.DB.prepare("SELECT actor, action, target_type, target_id, detail FROM audit_events").all()).results;

beforeEach(async () => {
  for (const table of ["deployed_versions", "releases", "audit_events", "promote_requests", "play_versions"])
    await baseEnv.DB.exec(`DELETE FROM ${table}`);
  await testersHave("v1.2.3");
  clearInstallationTokens();
});
afterEach(() => vi.restoreAllMocks());

const RUN = {
  event: "workflow_dispatch",
  path: ".github/workflows/promote.yml",
  display_title: "Promote v1.2.3",
  head_branch: "v1.2.3",
};

const promoteTagOf = (/** @type {Parameters<typeof promotedTags>[0]} */ run) => promotedTags(run).promoteTag;

describe("promotedTags", () => {
  test("a manual run of Promote on its own tag promotes that tag", () => {
    expect(promoteTagOf(RUN)).toBe("v1.2.3");
    expect(promoteTagOf({ ...RUN, path: ".github/workflows/promote.yml@refs/tags/v1.2.3" })).toBe("v1.2.3");
  });

  test.each([
    ["another event", { event: "push" }],
    ["another workflow", { path: ".github/workflows/release.yml" }],
    ["a lookalike workflow", { path: ".github/workflows/promote.yml.bak" }],
    ["a missing path", { path: undefined }],
    ["another title", { display_title: "Promote v1.2.3 now" }],
    ["a pre-release tag", { display_title: "Promote v1.2.3-rc1" }],
    ["a missing title", { display_title: undefined }],
    ["a run on another branch than the tag", { head_branch: "main" }],
    ["a run on a different tag", { head_branch: "v1.2.4" }],
    ["a missing branch", { head_branch: null }],
  ])("%s promotes nothing", (_, change) => {
    expect(promoteTagOf({ ...RUN, ...change })).toBeNull();
  });

  test("a run of Promote to Alpha is only ever an Alpha, and Promote never is", () => {
    const alpha = { ...RUN, path: ".github/workflows/promote-alpha.yml", display_title: "Promote v1.2.3 to Alpha" };
    expect(promotedTags(alpha)).toEqual({ promoteTag: null, alphaTag: "v1.2.3" });
    expect(promotedTags(RUN)).toEqual({ promoteTag: "v1.2.3", alphaTag: null });
    expect(promotedTags({ ...alpha, display_title: RUN.display_title })).toEqual({ promoteTag: null, alphaTag: null });
    expect(promotedTags({ ...alpha, path: RUN.path })).toEqual({ promoteTag: null, alphaTag: null });
    expect(promotedTags({ ...alpha, head_branch: "main" })).toEqual({ promoteTag: null, alphaTag: null });
  });
});

describe("the promote App's token", () => {
  test("signs as the promote App, finds the repository's installation and caches the token", async () => {
    const calls = stubGithub();
    const first = await promoteToken(adminEnv(), REPO);
    const second = await promoteToken(adminEnv(), REPO.toUpperCase());
    expect([first, second]).toEqual(["ghs_promote", "ghs_promote"]);
    expect(calls.map(call => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      `GET /repos/${REPO}/installation`,
      "POST /app/installations/77/access_tokens",
    ]);
    const claims = JSON.parse(atob(String(calls[0].auth).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    expect(claims.iss).toBe("Iv23promote");
  });

  test("a missing id or key is promote-app-not-configured, before any request", async () => {
    const calls = stubGithub();
    await expect(promoteToken(adminEnv({ PROMOTE_APP_CLIENT_ID: undefined }), REPO)).rejects.toThrow(
      "promote-app-not-configured",
    );
    await expect(promoteToken(adminEnv({ PROMOTE_APP_PRIVATE_KEY: undefined }), REPO)).rejects.toThrow(
      "promote-app-not-configured",
    );
    expect(calls).toEqual([]);
  });
});

describe("POST /api/products/:slug/parts/:part/promote", () => {
  test("dispatches Promote on the beta tag itself and audits it, returning no token", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    const calls = stubGithub();
    const response = await post();
    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toEqual({ tag: "v1.2.3", started: true, release: null });
    expect(JSON.stringify(body)).not.toContain("ghs_");
    const dispatches = calls.filter(call => call.url.endsWith("/dispatches"));
    expect(dispatches).toHaveLength(1);
    expect(dispatches[0]).toMatchObject({
      method: "POST",
      auth: "Bearer ghs_promote",
      body: { ref: "v1.2.3", inputs: { tag: "v1.2.3" } },
    });
    expect(calls.some(call => call.url === `https://api.github.com/repos/${REPO}`)).toBe(false);
    expect(await audits()).toEqual([
      {
        actor: "dev@localhost",
        action: "release.promote-requested",
        target_type: "product",
        target_id: "deaftly",
        detail: JSON.stringify({ repo: REPO, tag: "v1.2.3" }),
      },
    ]);
  });

  test("a Promote already waiting for that tag is returned and nothing is dispatched", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    const { id } = await createRelease(baseEnv, {
      repo: REPO,
      product: "deaftly",
      environment: "release",
      sha: "abc",
      ref: "v1.2.3",
      runId: 9,
      runAttempt: 1,
      promoteTag: "v1.2.3",
      callbackUrl: `https://api.github.com/repos/${REPO}/actions/runs/9/deployment_protection_rule`,
      installationId: 7,
    });
    const calls = stubGithub();
    const response = await post();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ started: false, tag: "v1.2.3", release: { id, promoteTag: "v1.2.3" } });
    expect(body.release.approveUrl).toContain("coraxia.example");
    expect(calls).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  test("a second request within ten minutes dispatches nothing, and one after ten minutes does", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    const calls = stubGithub();
    const dispatched = () => calls.filter(call => call.url.endsWith("/dispatches")).length;
    expect((await post()).status).toBe(202);
    const again = await post();
    expect([again.status, await again.json()]).toEqual([200, { tag: "v1.2.3", started: false, release: null }]);
    expect(dispatched()).toBe(1);
    expect(await audits()).toHaveLength(1);

    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    await baseEnv.DB.prepare("UPDATE promote_requests SET requested_at = ?").bind(old).run();
    expect((await post()).status).toBe(202);
    expect(dispatched()).toBe(2);

    const recent = new Date(Date.now() - 9 * 60_000).toISOString();
    await baseEnv.DB.prepare("UPDATE promote_requests SET requested_at = ?").bind(recent).run();
    expect((await post()).status).toBe(200);
    expect(dispatched()).toBe(2);
  });

  test("a failed dispatch frees the claim, so a retry dispatches straight away", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    stubGithub({ dispatch: 503 });
    expect((await post()).status).toBe(502);
    expect((await baseEnv.DB.prepare("SELECT COUNT(*) AS n FROM promote_requests").first())?.n).toBe(0);
    vi.restoreAllMocks();
    const calls = stubGithub();
    expect((await post()).status).toBe(202);
    expect(calls.filter(call => call.url.endsWith("/dispatches"))).toHaveLength(1);
  });

  test("a Promote approved in the last half hour counts as started, and an older one doesn't", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    const { id } = await createRelease(baseEnv, {
      repo: REPO,
      product: "deaftly",
      environment: "release",
      sha: "abc",
      ref: "v1.2.3",
      runId: 9,
      runAttempt: 1,
      promoteTag: "v1.2.3",
      callbackUrl: "https://api.github.com/x",
      installationId: 7,
    });
    const decide = (/** @type {number} */ minutesAgo) =>
      baseEnv.DB.prepare("UPDATE releases SET state = 'approved', decided_at = ?, decided_by = 'owner' WHERE id = ?")
        .bind(new Date(Date.now() - minutesAgo * 60_000).toISOString(), id)
        .run();
    const calls = stubGithub();
    await decide(20);
    const recent = await post();
    expect(recent.status).toBe(200);
    expect(await recent.json()).toMatchObject({ started: false, release: { id, state: "approved" } });
    expect(calls).toEqual([]);

    await decide(31);
    expect((await post()).status).toBe(202);
    expect(calls.filter(call => call.url.endsWith("/dispatches"))).toHaveLength(1);
  });

  test("a waiting Promote for another tag doesn't stop this one", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    await createRelease(baseEnv, {
      repo: REPO,
      product: "deaftly",
      environment: "release",
      sha: "abc",
      ref: "v1.2.1",
      runId: 8,
      runAttempt: 1,
      promoteTag: "v1.2.1",
      callbackUrl: "https://api.github.com/x",
      installationId: 7,
    });
    stubGithub();
    expect((await post()).status).toBe(202);
  });

  test("nothing to promote when beta equals production or there is no beta", async () => {
    stubGithub();
    await deployed("production", "v1.2.2");
    expect(await (await post()).json()).toEqual({ error: "nothing-to-promote" });
    await deployed("beta", "v1.2.2");
    const same = await post();
    expect([same.status, await same.json()]).toEqual([409, { error: "nothing-to-promote" }]);
  });

  test("unknown products and parts are 404, and a part without a release source is 409", async () => {
    stubGithub();
    expect((await post("/api/products/nope/parts/app/promote")).status).toBe(404);
    expect((await post("/api/products/deaftly/parts/nope/promote")).status).toBe(404);
    await withoutReleaseSource(async () => {
      const website = await post("/api/products/deaftly/parts/website/promote");
      expect([website.status, await website.json()]).toEqual([409, { error: "no-release-source" }]);
    });
  });

  test("a part with no Promote workflow is 409 and nothing is dispatched or audited", async () => {
    const calls = stubGithub();
    const response = await post("/api/products/deaftly/parts/website/promote");
    expect([response.status, await response.json()]).toEqual([409, { error: "not-promotable" }]);
    expect(calls).toEqual([]);
    expect(await audits()).toEqual([]);
  });

  test("a repository Engage doesn't gate is 409", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    await baseEnv.DB.exec("DELETE FROM release_repos WHERE repo = 'oneloneraven/deaftly'");
    try {
      stubGithub();
      const response = await post();
      expect([response.status, await response.json()]).toEqual([409, { error: "repo-not-gated" }]);
    } finally {
      await baseEnv.DB.exec(
        "INSERT INTO release_repos (repo, product, environments) VALUES ('oneloneraven/deaftly', 'deaftly', '[\"release\"]')",
      );
    }
  });

  test("an unconfigured Promote App is a stable 502 and audits nothing", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    stubGithub();
    const response = await post(PATH, adminEnv({ PROMOTE_APP_PRIVATE_KEY: undefined }));
    expect([response.status, await response.json()]).toEqual([502, { error: "promote-app-not-configured" }]);
    expect(await audits()).toEqual([]);
  });

  test.each([
    ["the App isn't installed on the repository", { installation: 404 }, "promote-unavailable"],
    ["GitHub refuses the dispatch because the workflow or tag is missing", { dispatch: 422 }, "promote-unavailable"],
    ["GitHub is down", { dispatch: 503 }, "github-503"],
  ])("when %s, the answer is a stable 502 and nothing is audited", async (_, status, code) => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    stubGithub(status);
    const response = await post();
    expect([response.status, await response.json()]).toEqual([502, { error: code }]);
    expect(await audits()).toEqual([]);
  });

  test("only POST is allowed", async () => {
    const response = await worker.fetch(new Request(`${HOST}${PATH}`), adminEnv(), makeCtx());
    expect(response.status).toBe(405);
  });
});

describe("POST /api/products/:slug/parts/:part/promote-alpha", () => {
  const ALPHA = `${PATH}-alpha`;
  const release = (/** @type {Record<string, unknown>} */ tags) =>
    createRelease(baseEnv, {
      repo: REPO,
      product: "deaftly",
      environment: "release",
      sha: "abc",
      ref: "v1.2.3",
      runId: 9,
      runAttempt: 1,
      callbackUrl: "https://api.github.com/x",
      installationId: 7,
      ...tags,
    });
  const dispatches = (/** @type {ReturnType<typeof stubGithub>} */ calls) =>
    calls.filter(call => call.url.endsWith("/dispatches"));

  test("sends the beta to the Alpha workflow on its own tag, and audits it", async () => {
    await deployed("production", "v1.2.2");
    await deployed("beta", "v1.2.3");
    const calls = stubGithub();
    const response = await post(ALPHA);
    expect([response.status, await response.json()]).toEqual([202, { tag: "v1.2.3", started: true, release: null }]);
    expect(dispatches(calls)).toMatchObject([
      {
        url: `https://api.github.com/repos/${REPO}/actions/workflows/promote-alpha.yml/dispatches`,
        body: { ref: "v1.2.3", inputs: { tag: "v1.2.3" } },
      },
    ]);
    expect(await audits()).toMatchObject([{ action: "release.alpha-requested", target_id: "deaftly" }]);
  });

  test("with no beta ahead, it sends what everyone has", async () => {
    await deployed("production", "v1.2.2");
    const calls = stubGithub();
    expect(await (await post(ALPHA)).json()).toMatchObject({ tag: "v1.2.2", started: true });
    expect(dispatches(calls)[0].body.ref).toBe("v1.2.2");
  });

  test("promoting a tag to everyone and to the Alpha don't stop each other", async () => {
    await deployed("beta", "v1.2.3");
    await release({ promoteTag: "v1.2.3" });
    const calls = stubGithub();
    expect((await post(ALPHA)).status).toBe(202);
    expect((await post(ALPHA)).status).toBe(200);
    await baseEnv.DB.exec("DELETE FROM releases");
    await release({ alphaTag: "v1.2.3" });
    expect((await post()).status).toBe(202);
    expect(dispatches(calls)).toHaveLength(2);
  });

  test("an Alpha already waiting is returned, and an approved one can be tried again", async () => {
    await deployed("beta", "v1.2.3");
    const { id } = await release({ alphaTag: "v1.2.3" });
    const calls = stubGithub();
    expect(await (await post(ALPHA)).json()).toMatchObject({
      started: false,
      release: { id, alphaTag: "v1.2.3", promoteTag: null },
    });
    expect(calls).toEqual([]);
    await baseEnv.DB.prepare("UPDATE releases SET state = 'approved', decided_at = ?")
      .bind(new Date().toISOString())
      .run();
    expect((await post(ALPHA)).status).toBe(202);
  });

  test("a part with no Alpha, or no release yet, is 409 and nothing is dispatched", async () => {
    const calls = stubGithub();
    const website = await post("/api/products/deaftly/parts/website/promote-alpha");
    expect([website.status, await website.json()]).toEqual([409, { error: "not-promotable" }]);
    const none = await post(ALPHA);
    expect([none.status, await none.json()]).toEqual([409, { error: "no-release-source" }]);
    expect(calls).toEqual([]);
  });
});

describe("releasing to production a version testers haven't had", () => {
  const skipAlpha = () => post(PATH, adminEnv(), { skipAlpha: true });

  test.each([
    ["testers have an older version", () => testersHave("v1.2.2")],
    ["testers have none", () => testersHave(null)],
    ["Google Play was last read too long ago", () => testersHave("v1.2.3", "2026-01-01T00:00:00.000Z")],
    ["Google Play was never read", () => baseEnv.DB.exec("DELETE FROM play_versions")],
  ])("is refused unless asked for, when %s, and the audit says so", async (_, arrange) => {
    await deployed("beta", "v1.2.3");
    await arrange();
    const calls = stubGithub();
    const refused = await post();
    expect([refused.status, await refused.json()]).toEqual([409, { error: "not-been-to-alpha" }]);
    expect(calls).toEqual([]);
    expect((await skipAlpha()).status).toBe(202);
    expect(JSON.parse(String((await audits())[0].detail))).toEqual({ repo: REPO, tag: "v1.2.3", skippedAlpha: true });
  });

  test("a version testers have needs no asking, and a malformed request is 400", async () => {
    await deployed("beta", "v1.2.3");
    stubGithub();
    expect((await post(PATH, adminEnv(), { skipAlpha: "yes" })).status).toBe(400);
    expect((await post()).status).toBe(202);
    expect(JSON.parse(String((await audits())[0].detail))).toEqual({ repo: REPO, tag: "v1.2.3" });
  });
});
