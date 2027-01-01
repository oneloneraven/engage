import { afterEach, beforeEach, expect, test, vi } from "vitest";

const page = { visibilityState: "visible" };
/** @type {object[]} */
let active;
let offline = false;
/** @type {import("vitest").Mock} */
let fetched;

const promotion = /** @type {const} */ ({
  slug: "deaftly",
  part: "app",
  repo: "oneloneraven/deaftly",
  tag: "v1.17.0",
  kind: "alpha",
});
const release = (/** @type {object} */ changes = {}) =>
  /** @type {any} */ ({
    id: "r1",
    repo: "OneLoneRaven/Deaftly",
    alphaTag: "v1.17.0",
    promoteTag: null,
    state: "pending",
    ...changes,
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  page.visibilityState = "visible";
  active = [];
  offline = false;
  fetched = vi.fn(async () => {
    if (offline) throw new Error("offline");
    return Response.json({ releases: active });
  });
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("document", {
    createElement: () => ({}),
    addEventListener: () => {},
    get visibilityState() {
      return page.visibilityState;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function started() {
  const promotions = await import("../src/ui/promotions-started.js");
  const { onRefresh } = await import("../src/ui/live.js");
  const refreshed = vi.fn();
  const redrawn = vi.fn();
  onRefresh(refreshed);
  promotions.onStarted(redrawn);
  promotions.recordStarted(promotion, []);
  return { ...promotions, refreshed, redrawn };
}

test("a started promotion is remembered at once, and refreshes every three seconds", async () => {
  const { startedFor, refreshed, redrawn } = await started();
  expect(startedFor("deaftly", "app")).toMatchObject({ tag: "v1.17.0", kind: "alpha", slow: false });
  expect(redrawn).toHaveBeenCalledTimes(1);
  expect(refreshed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(refreshed).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(refreshed).toHaveBeenCalledTimes(2);
});

test("it is forgotten once its release is listed, and refreshing stops", async () => {
  const { startedFor, refreshed } = await started();
  active = [release()];
  await vi.advanceTimersByTimeAsync(3_000);
  expect(startedFor("deaftly", "app")).toBeNull();
  expect(refreshed).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(refreshed).toHaveBeenCalledTimes(1);
  expect(fetched).toHaveBeenCalledTimes(1);
});

test("only a release of the same repository, tag and kind, new since it started, answers it", async () => {
  const { recordStarted, settle, startedFor } = await started();
  const old = release({ id: "old", outcome: "failed", state: "approved" });
  recordStarted(promotion, [old]);
  settle([
    old,
    release({ id: "other-tag", alphaTag: "v1.16.0" }),
    release({ id: "production", alphaTag: null, promoteTag: "v1.17.0" }),
    release({ id: "other-repo", repo: "oneloneraven/engage" }),
  ]);
  expect(startedFor("deaftly", "app")).not.toBeNull();
  settle([release({ state: "rejected" })]);
  expect(startedFor("deaftly", "app")).toBeNull();
});

test("after two minutes it stops refreshing quickly and says GitHub hasn't asked", async () => {
  const { startedFor, refreshed, redrawn } = await started();
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  expect(startedFor("deaftly", "app")).toMatchObject({ slow: true });
  expect(redrawn).toHaveBeenCalledTimes(2);
  const quick = refreshed.mock.calls.length;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(refreshed.mock.calls.length).toBeLessThanOrEqual(quick + 1);
});

test("ten minutes after starting it is forgotten, so Promote returns", async () => {
  const { startedFor, redrawn } = await started();
  await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
  expect(startedFor("deaftly", "app")).not.toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  expect(startedFor("deaftly", "app")).toBeNull();
  expect(redrawn).toHaveBeenCalledTimes(3);
});

test("nothing is asked for while the page is hidden, and a failed list request doesn't stop it", async () => {
  const { startedFor, refreshed } = await started();
  page.visibilityState = "hidden";
  await vi.advanceTimersByTimeAsync(9_000);
  expect(fetched).not.toHaveBeenCalled();
  expect(refreshed).not.toHaveBeenCalled();
  page.visibilityState = "visible";
  offline = true;
  await vi.advanceTimersByTimeAsync(6_000);
  expect(refreshed).toHaveBeenCalledTimes(2);
  expect(startedFor("deaftly", "app")).not.toBeNull();
});

test("it is forgotten on time while the page is hidden, and nothing is left running", async () => {
  const { redrawn } = await started();
  page.visibilityState = "hidden";
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(redrawn).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(vi.getTimerCount(), "only the minute's refresh").toBe(1);
  expect(fetched).not.toHaveBeenCalled();
});
