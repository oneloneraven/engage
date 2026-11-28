import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { gatedRepo } from "../src/releases/registry.js";
import { createRelease, decideRelease, getRelease, listReleases, spendRelease } from "../src/releases/store.js";

const base = {
  repo: "oneloneraven/climbing-logbook",
  product: "cl",
  environment: "production",
  sha: "abc123",
  ref: "v1.14.0",
  runId: 42,
  callbackUrl: "https://api.github.com/repos/oneloneraven/climbing-logbook/actions/runs/42/deployment_protection_rule",
  installationId: 7,
  runAttempt: 1,
};

const audits = async () =>
  (await env.DB.prepare("SELECT action, target_type FROM audit_events WHERE target_type = 'release' ORDER BY id").all())
    .results;

beforeEach(async () => {
  await env.DB.exec("DELETE FROM releases");
  await env.DB.exec("DELETE FROM audit_events");
});

test("the registry knows each gated repository, case-insensitively, and nothing else", async () => {
  expect(await gatedRepo(env, "OneLoneRaven/Climbing-Logbook")).toEqual({
    repo: "oneloneraven/climbing-logbook",
    product: "cl",
    environments: ["production", "infra"],
    tokenPolicy: {},
  });
  expect((await gatedRepo(env, "oneloneraven/deaftly"))?.environments).toEqual(["release"]);
  expect(await gatedRepo(env, "someone/else")).toBeNull();
});

test("a redelivered request while the first is pending stores one release", async () => {
  const first = await createRelease(env, base);
  const second = await createRelease(env, base);
  expect(first.created).toBe(true);
  expect(second).toEqual({ id: first.id, created: false });
  const [release] = await listReleases(env, { state: "pending" });
  expect(release).toMatchObject({ id: first.id, productName: "Climbing Logbook", runId: 42, state: "pending" });
  expect(await listReleases(env)).toHaveLength(1);
});

test("a re-run after a rejection asks again with a new pending release", async () => {
  const first = await createRelease(env, base);
  await decideRelease(env, first.id, "rejected", "owner@example.test");
  const again = await createRelease(env, base);
  expect(again.created).toBe(true);
  expect(again.id).not.toBe(first.id);
});

test("only a pending release can be decided, and every decision is audited", async () => {
  const { id } = await createRelease(env, base);
  const approved = await decideRelease(env, id, "approved", "owner@example.test", "Looks good");
  expect(approved).toMatchObject({ state: "approved", note: "Looks good", decidedBy: "owner@example.test" });
  await expect(decideRelease(env, id, "rejected", "owner@example.test")).rejects.toThrow("release-not-pending");
  const other = await createRelease(env, { ...base, environment: "infra" });
  await decideRelease(env, other.id, "expired", "github");
  expect(await audits()).toEqual([
    { action: "release.approved", target_type: "release" },
    { action: "release.expired", target_type: "release" },
  ]);
});

test("an approved release is spent once, and only by an exact match", async () => {
  const { id } = await createRelease(env, base);
  const match = { repo: base.repo, environment: "production", sha: "abc123", runId: 42 };
  expect(await spendRelease(env, match)).toBeNull();
  await decideRelease(env, id, "approved", "owner@example.test");
  for (const wrong of [
    { ...match, sha: "other" },
    { ...match, environment: "infra" },
    { ...match, runId: 43 },
    { ...match, repo: "oneloneraven/deaftly" },
  ])
    expect(await spendRelease(env, wrong)).toBeNull();
  const spent = await spendRelease(env, match);
  expect(spent).toMatchObject({ id, state: "spent" });
  expect(spent?.spentAt).not.toBeNull();
  expect(await spendRelease(env, match)).toBeNull();
  expect((await getRelease(env, id))?.state).toBe("spent");
});

test("a re-run's request moves the pending release to the new attempt and commit", async () => {
  const first = await createRelease(env, base);
  const again = await createRelease(env, { ...base, runAttempt: 2, sha: "def456" });
  expect(again).toEqual({ id: first.id, created: false });
  expect(await getRelease(env, first.id)).toMatchObject({ runAttempt: 2, sha: "def456", state: "pending" });
  expect(await listReleases(env)).toHaveLength(1);
});

test("an unknown attempt never erases a known one", async () => {
  const first = await createRelease(env, { ...base, runAttempt: 2 });
  await createRelease(env, { ...base, runAttempt: null });
  expect((await getRelease(env, first.id))?.runAttempt).toBe(2);
});

test("a release created without an attempt has none, and a later request can supply it", async () => {
  const first = await createRelease(env, { ...base, runAttempt: null });
  expect((await getRelease(env, first.id))?.runAttempt).toBeNull();
  await createRelease(env, { ...base, runAttempt: 1 });
  expect((await getRelease(env, first.id))?.runAttempt).toBe(1);
});

test("a decided release is never moved by a later request", async () => {
  const first = await createRelease(env, { ...base, runAttempt: 1 });
  await decideRelease(env, first.id, "approved", "owner@example.test");
  const again = await createRelease(env, { ...base, runAttempt: 2, sha: "def456" });
  expect(again.created).toBe(true);
  expect(await getRelease(env, first.id)).toMatchObject({ runAttempt: 1, sha: "abc123", state: "approved" });
});

test("a release recorded before the attempt was kept has none", async () => {
  await env.DB.prepare(
    "INSERT INTO releases (id, repo, product, environment, sha, run_id, callback_url, installation_id, created_at) VALUES ('old', 'oneloneraven/climbing-logbook', 'cl', 'production', 'abc123', 7, 'https://api.github.com/x', 7, '2026-01-01T00:00:00.000Z')",
  ).run();
  expect((await getRelease(env, "old"))?.runAttempt).toBeNull();
});
