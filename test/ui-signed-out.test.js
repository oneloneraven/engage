import { afterEach, beforeEach, expect, test, vi } from "vitest";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

async function load(/** @type {import("vitest").Mock} */ fetched) {
  vi.stubGlobal("fetch", fetched);
  const api = await import("../src/ui/api.js");
  const { isSignedOut } = await import("../src/ui/signed-out.js");
  return { ...api, isSignedOut };
}

const signedOutAnswer = () => new Response("<h1>Sign in</h1>", { status: 401 });

test("every request says it was made by script, so Access answers 401 rather than redirecting", async () => {
  const fetched = vi.fn().mockImplementation(async () => Response.json({}));
  const { getCounts, sendReply } = await load(fetched);
  await getCounts();
  await sendReply("a", "Hello");
  expect(fetched.mock.calls.map(([, options]) => options.headers)).toEqual([
    { "X-Requested-With": "XMLHttpRequest" },
    { "X-Requested-With": "XMLHttpRequest", "Content-Type": "application/json" },
  ]);
});

test("a 401 means signed out, and says so", async () => {
  const { getCounts, isSignedOut } = await load(vi.fn().mockImplementation(async () => signedOutAnswer()));
  await expect(getCounts()).rejects.toMatchObject({
    code: "signed-out",
    status: 401,
    message: "You've been signed out: sign in again, then try that again.",
  });
  expect(isSignedOut()).toBe(true);
});

test("any other answer means signed in again, and no answer changes nothing", async () => {
  const fetched = vi.fn().mockImplementationOnce(async () => signedOutAnswer());
  const { getCounts, isSignedOut } = await load(fetched);
  await expect(getCounts()).rejects.toThrow();
  fetched.mockRejectedValueOnce(new TypeError("offline"));
  await expect(getCounts()).rejects.toMatchObject({ code: "network" });
  expect(isSignedOut()).toBe(true);
  fetched.mockImplementationOnce(async () => Response.json({ error: "internal" }, { status: 500 }));
  await expect(getCounts()).rejects.toMatchObject({ status: 500 });
  expect(isSignedOut()).toBe(false);
  fetched.mockRejectedValueOnce(new TypeError("offline"));
  await expect(getCounts()).rejects.toMatchObject({ code: "network" });
  expect(isSignedOut()).toBe(false);
});
