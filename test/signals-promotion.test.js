import { env as baseEnv } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { readSignals } from "../src/signals/read.js";
import { makeEnv } from "./helpers.js";

const NOW = new Date("2026-11-25T12:00:00.000Z");
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const REPO = "a/App";
const minutesAgo = (/** @type {number} */ n) => new Date(NOW.getTime() - n * MINUTE_MS).toISOString();
const daysAgo = (/** @type {number} */ n) => new Date(NOW.getTime() - n * DAY_MS).toISOString();

const APP = {
  id: "app",
  name: "App",
  repos: [REPO],
  versions: { source: "github-releases", repo: REPO, promote: true, alpha: true, play: "com.example.app" },
};
const SITE = {
  id: "app",
  name: "App",
  repos: [REPO],
  versions: { source: "github-releases", repo: REPO, promote: true },
};

/** @param {unknown} part */
const usePart = part =>
  baseEnv.DB.prepare("UPDATE products SET parts = ? WHERE slug = 'cl'")
    .bind(JSON.stringify([part]))
    .run();

/** @param {"production" | "beta"} environment @param {string} version @param {number} [days] */
const deployed = (environment, version, days = 3) =>
  baseEnv.DB.prepare(
    "INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES ('cl', 'app', ?, ?, ?, ?)",
  )
    .bind(environment, version, daysAgo(days), minutesAgo(1))
    .run();

/** @param {{ published?: string | null, review?: string | null, rejected?: string | null }} [tracks] */
const play = ({ published = null, review = null, rejected = null } = {}) =>
  baseEnv.DB.prepare(
    "INSERT INTO play_versions (product, part, alpha_published, alpha_review, alpha_rejected, checked_at) VALUES ('cl', 'app', ?, ?, ?, ?)",
  )
    .bind(published, review, rejected, minutesAgo(5))
    .run();

let runs = 0;
/**
 * @param {{ column?: "promote_tag" | "alpha_tag", tag?: string, repo?: string, state?: string, outcome?: string | null, decidedAt?: string | null, dismissedAt?: string | null }} [row]
 */
const release = ({
  column = "promote_tag",
  tag = "v1.1.0",
  repo = "a/app",
  state = "pending",
  outcome = null,
  decidedAt = null,
  dismissedAt = null,
} = {}) =>
  baseEnv.DB.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, run_id, ${column}, callback_url, installation_id, created_at, state, outcome, decided_at, dismissed_at)
     VALUES (?, ?, 'cl', 'release', 'abc', ?, ?, 'https://api.github.com/x', 7, ?, ?, ?, ?, ?)`,
  )
    .bind(`r${++runs}`, repo, runs, tag, daysAgo(10), state, outcome, decidedAt, dismissedAt)
    .run();

/** @param {string} tag @param {number} minutes */
const claim = (tag, minutes) =>
  baseEnv.DB.prepare("INSERT INTO promote_requests (repo, tag, requested_at) VALUES (?, ?, ?)")
    .bind(REPO, tag, minutesAgo(minutes))
    .run();

const promotion = async () => (await readSignals(makeEnv(), NOW)).cl.parts[0].promotion;

/** A part with no Alpha, its beta three days ahead. */
async function betaAhead(days = 3) {
  await usePart(SITE);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0", days);
}

beforeEach(async () => {
  for (const table of ["deployed_versions", "play_versions", "releases", "promote_requests", "release_repos"])
    await baseEnv.DB.exec(`DELETE FROM ${table}`);
  await baseEnv.DB.prepare("INSERT INTO release_repos (repo, product, environments) VALUES (?, 'cl', '[]')")
    .bind(REPO)
    .run();
});

test("a beta ahead of production is ready for production", async () => {
  await betaAhead();
  expect(await promotion()).toEqual({ target: "production", tag: "v1.1.0", since: daysAgo(3), overdue: false });
});

test("it's overdue once the beta has waited past the product's amber days", async () => {
  await betaAhead(9);
  expect(await promotion()).toMatchObject({ overdue: true, since: daysAgo(9) });
});

test.each(["none", "rejected", "unknown"])("a version testers haven't had (%s) is ready for Alpha", async status => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0");
  if (status !== "unknown") await play({ rejected: status === "rejected" ? "v1.1.0" : null });
  expect(await promotion()).toEqual({ target: "alpha", tag: "v1.1.0", since: daysAgo(3), overdue: false });
});

test("with no beta the newest release can go to Alpha, and is never overdue", async () => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 30);
  await play();
  expect(await promotion()).toEqual({ target: "alpha", tag: "v1.0.0", since: daysAgo(30), overdue: false });
});

test("a version testers have is ready for production", async () => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0");
  await play({ published: "v1.1.0" });
  expect(await promotion()).toMatchObject({ target: "production", tag: "v1.1.0" });
});

test("a version Google is reviewing isn't counted", async () => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0");
  await play({ review: "v1.1.0" });
  expect(await promotion()).toBeNull();
});

test("nothing ahead and testers up to date has nothing to promote", async () => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 20);
  await play({ published: "v1.0.0" });
  expect(await promotion()).toBeNull();
});

test.each([
  ["a part Engage can't promote", { ...SITE, versions: { ...SITE.versions, promote: false } }],
  ["a part with no release source", { id: "app", name: "App", repos: [REPO] }],
])("%s has no promotion", async (_, part) => {
  await usePart(part);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0");
  expect(await promotion()).toBeNull();
});

test.each([
  ["pending", {}],
  ["just approved", { state: "approved", decidedAt: minutesAgo(5) }],
  ["approved six days ago with no outcome", { state: "approved", decidedAt: daysAgo(6) }],
  ["live while versions catch up", { state: "approved", outcome: "live", decidedAt: minutesAgo(20) }],
  ["failed and still needing the owner", { state: "approved", outcome: "failed", decidedAt: daysAgo(30) }],
])("a release of that tag that is %s isn't counted twice", async (_, row) => {
  await betaAhead();
  await release(row);
  expect(await promotion()).toBeNull();
});

test.each([
  ["approved long ago with no outcome", { state: "approved", decidedAt: daysAgo(8) }],
  ["live and caught up with", { state: "approved", outcome: "live", decidedAt: minutesAgo(40) }],
  ["failed and dismissed", { state: "approved", outcome: "failed", decidedAt: daysAgo(1), dismissedAt: minutesAgo(5) }],
  ["rejected", { state: "rejected", decidedAt: minutesAgo(5) }],
  ["for another tag", { tag: "v1.0.9" }],
  ["for another repository", { repo: "a/other" }],
  [
    "a failed one for Alpha",
    { column: /** @type {const} */ ("alpha_tag"), state: "approved", outcome: "failed", decidedAt: minutesAgo(5) },
  ],
])("a release that is %s leaves it ready", async (_, row) => {
  await betaAhead();
  await release(row);
  expect(await promotion()).toMatchObject({ target: "production" });
});

test.each([
  ["waiting", {}, null],
  ["going out", { state: "approved", decidedAt: minutesAgo(5) }, null],
  ["sent to Google before its next read", { state: "approved", outcome: "live", decidedAt: minutesAgo(5) }, null],
  ["sent to Google a while ago", { state: "approved", outcome: "live", decidedAt: minutesAgo(40) }, "alpha"],
])("an Alpha release %s", async (_, row, expected) => {
  await usePart(APP);
  await deployed("beta", "v1.1.0");
  await play();
  await release({ column: "alpha_tag", ...row });
  expect((await promotion())?.target ?? null).toBe(expected);
});

test.each([
  ["waiting", {}],
  ["going out", { state: "approved", decidedAt: minutesAgo(5) }],
])("a version %s straight to production isn't also ready for Alpha", async (_, row) => {
  await usePart(APP);
  await deployed("production", "v1.0.0", 20);
  await deployed("beta", "v1.1.0");
  await play();
  await release(row);
  expect(await promotion()).toBeNull();
});

test.each([
  ["production", "v1.1.0", 9, null],
  ["production", "v1.1.0", 11, "production"],
  ["production", "v1.1.0 to Alpha", 1, null],
])("a %s request claimed as %s %s minutes ago", async (_, claimed, minutes, expected) => {
  await betaAhead();
  await claim(claimed, minutes);
  expect((await promotion())?.target ?? null).toBe(expected);
});

test("a fresh Alpha claim hides the Alpha promotion", async () => {
  await usePart(APP);
  await deployed("beta", "v1.1.0");
  await play();
  await claim("v1.1.0 to Alpha", 1);
  expect(await promotion()).toBeNull();
});
