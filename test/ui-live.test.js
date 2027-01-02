import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** @type {() => void} */
let changeVisibility;
const page = { visibilityState: "visible" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  page.visibilityState = "visible";
  vi.stubGlobal("document", {
    createElement: () => ({}),
    addEventListener: (/** @type {string} */ _type, /** @type {() => void} */ listener) => {
      changeVisibility = listener;
    },
    get visibilityState() {
      return page.visibilityState;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function failing() {
  const { onRefresh, refreshNow } = await import("../src/ui/live.js");
  const listener = vi.fn().mockRejectedValue(new Error("offline"));
  onRefresh(listener);
  await refreshNow();
  return listener;
}

test("a failed refresh is tried again five seconds later, then left alone once it works", async () => {
  const listener = await failing();
  listener.mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(4_999);
  expect(listener).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(listener).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(listener).toHaveBeenCalledTimes(2);
});

test("it is tried again three times at most before the next minute's refresh", async () => {
  const listener = await failing();
  await vi.advanceTimersByTimeAsync(59_000);
  expect(listener).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(listener).toHaveBeenCalledTimes(5);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(listener).toHaveBeenCalledTimes(5);
});

test("a hidden page isn't refreshed, and coming back starts the tries afresh", async () => {
  const listener = await failing();
  page.visibilityState = "hidden";
  changeVisibility();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(listener).toHaveBeenCalledTimes(1);
  page.visibilityState = "visible";
  changeVisibility();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(listener).toHaveBeenCalledTimes(5);
});

test("while signed out, a failed refresh waits for the next minute's", async () => {
  const { setSignedOut } = await import("../src/ui/signed-out.js");
  setSignedOut(true);
  const listener = await failing();
  await vi.advanceTimersByTimeAsync(59_000);
  expect(listener).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(listener).toHaveBeenCalledTimes(2);
});

/** A fetch that never answers until it's given up. @param {string} _path @param {{ signal?: AbortSignal }} options */
const hang = (_path, { signal }) =>
  new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));

test("counts that get no answer are given up after ten seconds, and the next caller asks afresh", async () => {
  const fetched = vi
    .fn()
    .mockImplementationOnce(hang)
    .mockResolvedValue(Response.json({ byProduct: {} }));
  vi.stubGlobal("fetch", fetched);
  const { getCounts } = await import("../src/ui/api.js");
  const first = expect(getCounts()).rejects.toMatchObject({ code: "network" });
  const shared = expect(getCounts()).rejects.toMatchObject({ code: "network" });
  await vi.advanceTimersByTimeAsync(10_000);
  await Promise.all([first, shared]);
  expect(fetched).toHaveBeenCalledTimes(1);
  await expect(getCounts()).resolves.toEqual({ byProduct: {} });
});

test("an answer that stops half way is given up too", async () => {
  vi.stubGlobal("fetch", async (/** @type {string} */ path, /** @type {{ signal?: AbortSignal }} */ options) => ({
    ok: true,
    status: 200,
    json: () => hang(path, options),
  }));
  const { getCounts } = await import("../src/ui/api.js");
  const counts = expect(getCounts()).rejects.toMatchObject({ code: "network" });
  await vi.advanceTimersByTimeAsync(10_000);
  await counts;
});
