import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { partsOf } from "../src/signals/parts.js";
import { readSignals } from "../src/signals/read.js";
import { partVersionsOf, refreshVersions } from "../src/signals/versions.js";
import { makeEnv, withoutReleaseSource } from "./helpers.js";

const EARLIER = new Date("2026-11-20T09:00:00.000Z");
const NOW = new Date("2026-11-25T12:05:00.000Z");
const DAY_MS = 86_400_000;
const REPO = "oneloneraven/deaftly";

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

const appEnv = () => makeEnv({ GITHUB_APP_CLIENT_ID: "123", GITHUB_APP_PRIVATE_KEY: pem });

const apk = { assets: [{ name: "deaftly-1.apk" }] };
/** @param {string} tag @param {Record<string, unknown>} [rest] */
const release = (tag, rest = {}) => ({ tag_name: tag, draft: false, prerelease: false, assets: [], ...rest });

/** @param {{ releases?: unknown[] | number, latest?: unknown | number }} answers */
function stubReleases({ releases = [], latest = release("v1.0.0") }) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.endsWith(`/repos/${REPO}/releases?per_page=100`))
      return typeof releases === "number" ? new Response("{}", { status: releases }) : Response.json(releases);
    if (url.endsWith(`/repos/${REPO}/releases/latest`))
      return typeof latest === "number" ? new Response("{}", { status: latest }) : Response.json(latest);
    return new Response("unexpected", { status: 599 });
  });
}

/** @param {string} environment */
const rowOf = environment =>
  baseEnv.DB.prepare(
    "SELECT version, first_seen, last_seen FROM deployed_versions WHERE product = 'deaftly' AND part = 'app' AND environment = ?",
  )
    .bind(environment)
    .first();

beforeEach(async () => {
  await baseEnv.DB.exec("DELETE FROM deployed_versions");
  clearInstallationTokens();
});
afterEach(() => vi.restoreAllMocks());

test("a beta is the newest pre-release that isn't a draft and carries an APK; production is the latest release", () => {
  const releases = [
    release("v1.3.0", { draft: true, prerelease: true, ...apk }),
    release("v1.2.1", { prerelease: true }),
    release("v1.2.0", { prerelease: true, ...apk }),
    release("v1.1.0", { prerelease: true, ...apk }),
  ];
  expect(partVersionsOf(releases, release("v1.0.0"), ".apk")).toMatchObject({ beta: "v1.2.0", production: "v1.0.0" });
});

test("no beta when no pre-release has an APK, or its tag isn't a plain version", () => {
  expect(partVersionsOf([release("v1.2.0", { prerelease: true })], release("v1.0.0"), ".apk").beta).toBeNull();
  expect(partVersionsOf([release("v1.2.0", { ...apk })], release("v1.0.0"), ".apk").beta).toBeNull();
  expect(partVersionsOf([release("v 1/2", { prerelease: true, ...apk })], release("v1.0.0"), ".apk").beta).toBeNull();
  expect(partVersionsOf([], null, ".apk")).toEqual({ beta: null, production: null, lead: null });
  expect(partVersionsOf([], release("<script>"), ".apk").production).toBeNull();
});

test("a pre-release older than production, left behind by a promotion, isn't a beta; a newer one is", () => {
  const older = [release("v1.23.11", { prerelease: true, ...apk })];
  expect(partVersionsOf(older, release("v1.23.12"), ".apk")).toEqual({
    beta: null,
    production: "v1.23.12",
    lead: null,
  });
  expect(partVersionsOf(older, release("v1.23.11"), ".apk").beta).toBeNull();
  const newer = [release("v1.24.0", { prerelease: true, ...apk }), release("v1.23.11", { prerelease: true, ...apk })];
  expect(partVersionsOf(newer, release("v1.23.12"), ".apk").beta).toBe("v1.24.0");
  const mixed = [
    release("v1.23.13", { prerelease: true }),
    ...older,
    release("v1.23.14", { prerelease: true, ...apk }),
  ];
  expect(partVersionsOf(mixed, release("v1.23.12"), ".apk").beta).toBe("v1.23.14");
});

test("without a required asset, a newer pre-release with no assets is the beta; drafts and older ones still aren't", () => {
  const releases = [release("v1.3.0", { draft: true, prerelease: true }), release("v1.2.0", { prerelease: true })];
  expect(partVersionsOf(releases, release("v1.0.0"), null).beta).toBe("v1.2.0");
  expect(partVersionsOf(releases, release("v1.0.0"), ".apk").beta).toBeNull();
  expect(partVersionsOf(releases, release("v1.2.0"), null).beta).toBeNull();
});

test("versions compare numerically, so v1.10.0 is newer than v1.9.0", () => {
  const beta = [release("v1.10.0", { prerelease: true, ...apk })];
  expect(partVersionsOf(beta, release("v1.9.0"), ".apk").beta).toBe("v1.10.0");
  const old = [release("v1.9.0", { prerelease: true, ...apk })];
  expect(partVersionsOf(old, release("v1.10.0"), ".apk").beta).toBeNull();
});

/** @param {string} tag @param {string} published @param {string} [attached] */
const betaRelease = (tag, published, attached) =>
  release(tag, {
    prerelease: true,
    published_at: published,
    assets: attached ? [{ name: "deaftly-1.apk", created_at: attached }] : [],
  });

test("beta's lead counts every beta newer than production, from when the first could reach testers", () => {
  const releases = [
    betaRelease("v1.26.0", "2026-11-22T14:51:18Z", "2026-11-22T15:14:00Z"),
    betaRelease("v1.25.0", "2026-11-22T12:00:33Z"),
    betaRelease("v1.24.0", "2026-11-21T22:47:03Z", "2026-11-21T23:09:40Z"),
    betaRelease("v1.23.11", "2026-11-21T16:52:10Z", "2026-11-21T17:06:35Z"),
  ];
  expect(partVersionsOf(releases, release("v1.23.12"), ".apk").lead).toEqual({
    since: "2026-11-21T23:09:40.000Z",
    releases: 2,
  });
  expect(partVersionsOf(releases, release("v1.23.12"), null).lead).toEqual({
    since: "2026-11-21T22:47:03.000Z",
    releases: 3,
  });
});

test("a Promote leaves only the betas newer than it in the lead", () => {
  const releases = [
    betaRelease("v1.3.0", "2026-11-24T09:00:00Z"),
    release("v1.2.0", { published_at: "2026-11-23T09:00:00Z" }),
    betaRelease("v1.1.0", "2026-11-22T09:00:00Z"),
  ];
  expect(partVersionsOf(releases, release("v1.2.0"), null).lead).toEqual({
    since: "2026-11-24T09:00:00.000Z",
    releases: 1,
  });
});

test("the lead has no start when GitHub gives no usable date, and still counts", () => {
  const releases = [betaRelease("v1.2.0", "soon"), release("v1.1.0", { prerelease: true })];
  expect(partVersionsOf(releases, release("v1.0.0"), null).lead).toEqual({ since: null, releases: 2 });
});

test("a new beta moves the version, not the start of the lead", async () => {
  const first = betaRelease("v1.2.0", "2026-11-15T09:00:00Z", "2026-11-15T09:30:00Z");
  const beta = async () => (await readSignals(makeEnv(), NOW)).deaftly.parts.find(part => part.id === "app")?.beta;
  stubReleases({ releases: [first] });
  await refreshVersions(appEnv(), EARLIER);
  expect(await beta()).toMatchObject({ version: "v1.2.0", since: "2026-11-15T09:30:00.000Z", releases: 1 });
  stubReleases({ releases: [betaRelease("v1.3.0", "2026-11-25T11:00:00Z", "2026-11-25T11:30:00Z"), first] });
  await refreshVersions(appEnv(), NOW);
  expect(await beta()).toMatchObject({
    version: "v1.3.0",
    since: "2026-11-15T09:30:00.000Z",
    releases: 2,
    amber: true,
  });
});

test("with nothing in production, a beta's time is when it was first seen", async () => {
  stubReleases({ releases: [betaRelease("v1.2.0", "2026-11-15T09:00:00Z", "2026-11-15T09:30:00Z")], latest: 404 });
  await refreshVersions(appEnv(), NOW);
  const parts = (await readSignals(makeEnv(), NOW)).deaftly.parts;
  expect(parts.find(part => part.id === "app")?.beta).toMatchObject({ production: null, since: NOW.toISOString() });
});

test("the refresh records a part's beta and production under its part, leaving the product's own rows", async () => {
  await baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, environment, version, first_seen, last_seen) VALUES ('deaftly', 'beta', 'v9', ?, ?)",
  )
    .bind(EARLIER.toISOString(), EARLIER.toISOString())
    .run();
  stubReleases({ releases: [release("v1.2.0", { prerelease: true, ...apk })] });
  await refreshVersions(appEnv(), NOW);
  const now = NOW.toISOString();
  expect(await rowOf("beta")).toEqual({ version: "v1.2.0", first_seen: now, last_seen: now });
  expect(await rowOf("production")).toEqual({ version: "v1.0.0", first_seen: now, last_seen: now });
  expect(
    await baseEnv.DB.prepare("SELECT version FROM deployed_versions WHERE product = 'deaftly' AND part = ''").first(),
  ).toEqual({ version: "v9" });
});

test("the same version only moves last seen; a different one resets first seen", async () => {
  stubReleases({ releases: [release("v1.2.0", { prerelease: true, ...apk })] });
  await refreshVersions(appEnv(), EARLIER);
  await refreshVersions(appEnv(), NOW);
  expect(await rowOf("beta")).toEqual({
    version: "v1.2.0",
    first_seen: EARLIER.toISOString(),
    last_seen: NOW.toISOString(),
  });
  stubReleases({ releases: [release("v1.3.0", { prerelease: true, ...apk })] });
  await refreshVersions(appEnv(), new Date(NOW.getTime() + DAY_MS));
  expect((await rowOf("beta"))?.first_seen).toBe(new Date(NOW.getTime() + DAY_MS).toISOString());
});

test("a failed read leaves the rows and logs a class, never a body", async () => {
  stubReleases({ releases: [release("v1.2.0", { prerelease: true, ...apk })] });
  await refreshVersions(appEnv(), EARLIER);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const logged = vi.spyOn(console, "log").mockImplementation(() => {});
  stubReleases({ releases: 502 });
  await refreshVersions(appEnv(), NOW);
  expect(await rowOf("beta")).toMatchObject({ version: "v1.2.0", last_seen: EARLIER.toISOString() });
  const output = JSON.stringify([...warn.mock.calls, ...logged.mock.calls]);
  expect(output).toContain("github-502");
  expect(output).not.toContain("ghs_");
});

test("a read that throws leaves every stored version as it was", async () => {
  await deployed("production", "v1.0.0", 30);
  await deployed("beta", "v1.1.0", 3);
  const all = async () =>
    (await baseEnv.DB.prepare("SELECT * FROM deployed_versions ORDER BY product, part, environment").all()).results;
  const before = await all();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
  await refreshVersions(appEnv(), NOW);
  expect(await all()).toEqual(before);
});

test("a part with versions but no Promote workflow has no promote repository", async () => {
  const parts = (await readSignals(makeEnv(), NOW)).deaftly.parts;
  expect(parts.find(part => part.id === "website")?.promoteRepo).toBeNull();
});

test("only the three parts with a Promote workflow are promotable", async () => {
  const rows = (await baseEnv.DB.prepare("SELECT slug, parts FROM products ORDER BY slug").all()).results;
  const promotable = rows.flatMap(row =>
    partsOf(row.parts)
      .filter(part => part.versions?.promote)
      .map(part => `${row.slug}/${part.id}`),
  );
  expect(promotable).toEqual(["brand/website", "cl/web-app", "deaftly/app"]);
});

test("no release yet is production-less, and a beta that is no longer one is removed", async () => {
  stubReleases({ releases: [release("v1.2.0", { prerelease: true, ...apk })] });
  await refreshVersions(appEnv(), EARLIER);
  stubReleases({ releases: [release("v1.2.0", { ...apk })], latest: 404 });
  await refreshVersions(appEnv(), NOW);
  expect(await rowOf("beta")).toBeNull();
  expect(await rowOf("production")).toMatchObject({ version: "v1.0.0" });
});

test("a versions source naming a repository that isn't the part's own is ignored", () => {
  const parts = partsOf(
    JSON.stringify([
      { id: "a", name: "A", repos: [REPO], versions: { source: "github-releases", repo: REPO } },
      { id: "b", name: "B", repos: [REPO], versions: { source: "github-releases", repo: "someone/else" } },
      { id: "c", name: "C", repos: [REPO], versions: { source: "elsewhere", repo: REPO } },
      { id: "d", name: "D", repos: [REPO] },
    ]),
  );
  expect(parts.map(part => part.versions?.repo ?? null)).toEqual([REPO, null, null, null]);
  expect(parts[0].versions?.promote).toBe(false);
});

/** @param {string} environment @param {string} version @param {number} daysAgo */
const deployed = (environment, version, daysAgo) =>
  baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES ('deaftly', 'app', ?, ?, ?, ?)",
  )
    .bind(environment, version, new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString(), NOW.toISOString())
    .run();

test("a part's beta shows only when it differs from production, amber after the product's days", async () => {
  await deployed("production", "v1.0.0", 30);
  await deployed("beta", "v1.1.0", 3);
  const part = async () => (await readSignals(makeEnv(), NOW)).deaftly.parts.find(candidate => candidate.id === "app");
  expect((await part())?.beta).toEqual({
    version: "v1.1.0",
    production: "v1.0.0",
    since: new Date(NOW.getTime() - 3 * DAY_MS).toISOString(),
    releases: null,
    amber: false,
  });
  expect((await part())?.promoteRepo).toBe(REPO);
  await baseEnv.DB.exec("UPDATE products SET beta_amber_days = 2 WHERE slug = 'deaftly'");
  try {
    expect((await part())?.beta?.amber).toBe(true);
  } finally {
    await baseEnv.DB.exec("UPDATE products SET beta_amber_days = 7 WHERE slug = 'deaftly'");
  }
  await baseEnv.DB.exec("UPDATE deployed_versions SET version = 'v1.0.0' WHERE environment = 'beta'");
  expect((await part())?.beta).toBeNull();
  expect((await readSignals(makeEnv(), NOW)).deaftly.beta).toBeNull();
});

test("a part without a release source has no beta, and the other part's versions don't leak in", async () => {
  await deployed("production", "v1.0.0", 30);
  await deployed("beta", "v1.1.0", 3);
  await withoutReleaseSource(async () => {
    const website = (await readSignals(makeEnv(), NOW)).deaftly.parts.find(candidate => candidate.id === "website");
    expect(website).toMatchObject({ beta: null, promoteRepo: null });
  });
});

const WEBSITE = "oneloneraven/deaftly-website";
const CL = "oneloneraven/climbing-logbook";

/**
 * One repository's releases, and how each tag's deploys ended: newest status first, as GitHub lists them. `signed`
 * names the tags whose app was also signed, which GitHub records as a deploy to `release`.
 * @param {string} repo
 * @param {{ releases?: unknown[], latest?: unknown, deploys?: Record<string, string[][]> | number, signed?: string[] }} answers
 */
function stubDeploys(repo, { releases = [], latest, deploys = {}, signed = [] }) {
  /** @type {string[]} */
  const asked = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname === "/orgs/oneloneraven/installation") return Response.json({ id: 42 });
    if (url.pathname === "/app/installations/42/access_tokens")
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.pathname === `/repos/${repo}/releases`) return Response.json(releases);
    if (url.pathname === `/repos/${repo}/releases/latest`)
      return latest ? Response.json(latest) : new Response("{}", { status: 404 });
    if (url.pathname === `/repos/${repo}/deployments`) {
      const tag = String(url.searchParams.get("ref"));
      asked.push(tag);
      if (typeof deploys === "number") return new Response("{}", { status: deploys });
      const made = (deploys[tag] ?? []).map((_, n) => ({ id: `${tag}-${n}`, environment: "production" }));
      if (signed.includes(tag)) made.unshift({ id: `${tag}-signed`, environment: "release" });
      return Response.json(made);
    }
    if (url.pathname.endsWith("-signed/statuses")) return Response.json([{ state: "success" }]);
    const status = /^\/repos\/(.+)\/deployments\/(.+)-(\d+)\/statuses$/.exec(url.pathname);
    if (status?.[1] === repo && typeof deploys === "object")
      return Response.json(deploys[status[2]][Number(status[3])].map(state => ({ state })));
    return new Response("unexpected", { status: 599 });
  });
  return asked;
}

/** @param {string} product @param {string} part @param {string} environment */
const versionOf = async (product, part, environment) =>
  (
    await baseEnv.DB.prepare("SELECT version FROM deployed_versions WHERE product = ? AND part = ? AND environment = ?")
      .bind(product, part, environment)
      .first()
  )?.version ?? null;

const liveEvents = async () =>
  (await baseEnv.DB.prepare("SELECT version FROM events WHERE type = 'version.live' ORDER BY id").all()).results.map(
    row => row.version,
  );

const websiteLive = () => versionOf("deaftly", "website", "production");

/** @param {string} tag @param {string[][]} deploys */
async function websiteReleases(tag, deploys) {
  const asked = stubDeploys(WEBSITE, { releases: [release(tag)], latest: release(tag), deploys: { [tag]: deploys } });
  await refreshVersions(appEnv(), NOW);
  return asked;
}

test.each([
  ["is waiting for approval", [["waiting"]]],
  ["is under way", [["in_progress", "queued", "waiting"]]],
  ["was rejected", [["error", "waiting"]]],
  ["failed", [["failure", "in_progress", "waiting"]]],
  ["hasn't started", []],
])("a published version whose deploy %s isn't live, and the one that is stays", async (_, deploys) => {
  await websiteReleases("v1.0.0", [["success", "in_progress", "waiting"]]);
  await baseEnv.DB.exec("DELETE FROM events");
  await websiteReleases("v1.1.0", deploys);
  expect(await websiteLive()).toBe("v1.0.0");
  expect(await liveEvents()).toEqual([]);
});

test("a version whose app has been signed isn't live until it's deployed", async () => {
  await websiteReleases("v1.0.0", [["success"]]);
  const answers = { latest: release("v1.1.0"), signed: ["v1.1.0"] };
  stubDeploys(WEBSITE, { ...answers, deploys: { "v1.1.0": [["waiting"]] } });
  await refreshVersions(appEnv(), NOW);
  expect(await websiteLive()).toBe("v1.0.0");
  stubDeploys(WEBSITE, { ...answers, deploys: { "v1.1.0": [["success", "waiting"]] } });
  await refreshVersions(appEnv(), NOW);
  expect(await websiteLive()).toBe("v1.1.0");
});

test("a version is live once any deploy of it has succeeded, even one replaced since", async () => {
  await baseEnv.DB.exec("DELETE FROM events");
  await websiteReleases("v1.1.0", [
    ["failure", "waiting"],
    ["inactive", "success", "waiting"],
  ]);
  expect(await websiteLive()).toBe("v1.1.0");
  expect(await liveEvents()).toEqual(["v1.1.0"]);
});

test("GitHub is only asked about a version's deploys until it's live", async () => {
  expect(await websiteReleases("v1.1.0", [["success"]])).toEqual(["v1.1.0"]);
  expect(await websiteReleases("v1.1.0", [["success"]])).toEqual([]);
});

test("when a deploy can't be read, the version that was live stays", async () => {
  await websiteReleases("v1.0.0", [["success"]]);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  stubDeploys(WEBSITE, { latest: release("v1.1.0"), deploys: 502 });
  await refreshVersions(appEnv(), NOW);
  expect(await websiteLive()).toBe("v1.0.0");
});

test("a pre-release shows once it's deployed, and the one before it stays until then", async () => {
  const [first, second] = [
    betaRelease("v1.1.0", "2026-11-20T09:00:00Z"),
    betaRelease("v1.2.0", "2026-11-24T09:00:00Z"),
  ];
  const beta = async () => (await readSignals(makeEnv(), NOW)).cl.parts.find(part => part.id === "web-app")?.beta;
  const latest = release("v1.0.0");
  const refresh = async (/** @type {Parameters<typeof stubDeploys>[1]} */ answers) => {
    stubDeploys(CL, answers);
    await refreshVersions(appEnv(), NOW);
  };
  await refresh({ releases: [first], latest, deploys: { "v1.1.0": [["waiting"]] } });
  expect(await beta()).toBeNull();
  await refresh({ releases: [first], latest, deploys: { "v1.1.0": [["success"]] } });
  await refresh({ releases: [second, first], latest, deploys: { "v1.2.0": [["waiting"]] } });
  expect(await beta()).toMatchObject({ version: "v1.1.0", releases: 1 });
  await refresh({ releases: [second], latest: release("v1.1.0"), deploys: { "v1.2.0": [["waiting"]] } });
  expect(await versionOf("cl", "web-app", "production")).toBe("v1.1.0");
  expect(await beta()).toBeNull();
  await refresh({ releases: [second], latest: release("v1.1.0"), deploys: { "v1.2.0": [["success"]] } });
  expect(await beta()).toMatchObject({ version: "v1.2.0", releases: 1 });
});
