import { afterEach, expect, test, vi } from "vitest";
import { GuardianUnavailable, guardianConfigured, guardianResults } from "../src/guardian/client.js";

const URL_ = "https://guardian.example.test/v1/results";
const ID = "guardian-client-id.access";
const SECRET = "guardian-client-secret-9c2e";
const env = { GUARDIAN_RESULTS_URL: URL_, GUARDIAN_CLIENT_ID: ID, GUARDIAN_CLIENT_SECRET: SECRET };

const result = (/** @type {Record<string, unknown>} */ over = {}) => ({
  target: "engage",
  check: "deploy-keys",
  title: "Deploy keys",
  status: "fail",
  reason: "A key",
  link: "https://github.com/oneloneraven/engage/settings/keys",
  checkedAt: "2026-11-28T10:00:00.000Z",
  fix: { kind: "github", path: "/?open=result&target=engage&check=deploy-keys" },
  exceptionPath: "/?open=exception&target=engage&check=deploy-keys",
  ...over,
});
const answer = (/** @type {Record<string, unknown>} */ over = {}) => ({
  standard: { version: "v1.18.0" },
  results: [result()],
  ...over,
});

afterEach(() => vi.restoreAllMocks());

/** @param {(input: unknown, init?: RequestInit) => Promise<Response>} impl */
const stub = impl => vi.spyOn(globalThis, "fetch").mockImplementation(/** @type {any} */ (impl));

/** @param {unknown} body */
const reply = body => stub(async () => Response.json(body));

/** @param {Record<string, unknown>} e @param {string} reason */
async function unavailable(e, reason) {
  const error = await guardianResults(/** @type {any} */ (e)).catch(caught => caught);
  expect(error).toBeInstanceOf(GuardianUnavailable);
  expect(error.message).toBe(reason);
  expect(error.message).not.toContain(SECRET);
  return error;
}

test("asks for the results with Engage's service token, refusing redirects, within ten seconds", async () => {
  const spy = reply(answer());
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const body = await guardianResults(env);
  expect(spy).toHaveBeenCalledOnce();
  const [url, init] = spy.mock.calls[0];
  expect(String(url)).toBe(URL_);
  expect(init?.headers).toEqual({ "CF-Access-Client-Id": ID, "CF-Access-Client-Secret": SECRET });
  expect(init?.redirect).toBe("manual");
  expect(timeout).toHaveBeenCalledWith(10_000);
  expect(body).toEqual({ standard: "v1.18.0", results: [result()] });
});

test("no pinned standard gives a null version, and a result with no link keeps a null one", async () => {
  reply(answer({ standard: null, results: [result({ link: null, status: "skipped" })] }));
  expect(await guardianResults(env)).toEqual({ standard: null, results: [result({ link: null, status: "skipped" })] });
});

test("a Guardian that doesn't send links yet gives none", async () => {
  const { fix, exceptionPath, ...older } = result();
  reply(answer({ results: [older] }));
  expect((await guardianResults(env)).results).toEqual([{ ...older, fix: null, exceptionPath: null }]);
});

test("a link that isn't a path on Guardian's page is dropped, and the result is kept", async () => {
  for (const path of [
    "https://elsewhere.example/?a",
    "//elsewhere.example/?a",
    "javascript:alert(1)",
    "",
    7,
    null,
    `/?${"a".repeat(2000)}`,
  ]) {
    reply(answer({ results: [result({ fix: { kind: "github", path }, exceptionPath: path })] }));
    expect((await guardianResults(env)).results).toEqual([result({ fix: null, exceptionPath: null })]);
    vi.restoreAllMocks();
  }
  for (const fix of ["github", [], { path: "/?open=result" }]) {
    reply(answer({ results: [result({ fix })] }));
    expect((await guardianResults(env)).results[0].fix).toBeNull();
    vi.restoreAllMocks();
  }
});

test("an empty list of results is an answer", async () => {
  reply(answer({ results: [] }));
  expect((await guardianResults(env)).results).toEqual([]);
});

test("is configured only with the URL, the client id and the secret", () => {
  expect(guardianConfigured(env)).toBe(true);
  expect(guardianConfigured({})).toBe(false);
  expect(guardianConfigured({ ...env, GUARDIAN_RESULTS_URL: "" })).toBe(false);
  expect(guardianConfigured({ ...env, GUARDIAN_CLIENT_ID: " " })).toBe(false);
  expect(guardianConfigured({ ...env, GUARDIAN_CLIENT_SECRET: undefined })).toBe(false);
});

test.each([
  ["URL", { GUARDIAN_RESULTS_URL: undefined }],
  ["client id", { GUARDIAN_CLIENT_ID: "" }],
  ["client secret", { GUARDIAN_CLIENT_SECRET: "  " }],
])("not configured without the %s, and nothing is sent", async (_name, missing) => {
  const spy = reply(answer());
  await unavailable({ ...env, ...missing }, "not-configured");
  expect(spy).not.toHaveBeenCalled();
});

test.each([401, 403, 404, 500])("a %i answer is unavailable by its status", async status => {
  stub(async () => new Response("{}", { status }));
  await unavailable(env, `guardian-${status}`);
});

test("a redirect is refused, never followed", async () => {
  const spy = stub(async () => new Response(null, { status: 302, headers: { Location: "https://elsewhere.test/" } }));
  await unavailable(env, "guardian-302");
  expect(spy).toHaveBeenCalledOnce();
});

test("a network failure is unreachable", async () => {
  stub(async () => {
    throw new TypeError("network down");
  });
  await unavailable(env, "unreachable");
});

test("a request still open after the timeout is unreachable", async () => {
  const controller = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  stub(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
        controller.abort();
      }),
  );
  await unavailable(env, "unreachable");
});

test.each([
  ["not JSON", () => new Response("<html>", { status: 200 })],
  ["a list", () => Response.json([])],
  ["null", () => Response.json(null)],
  ["no results", () => Response.json({ standard: null })],
  ["results that aren't a list", () => Response.json({ standard: null, results: {} })],
  ["a standard with no version", () => Response.json(answer({ standard: {} }))],
  ["a standard that's a string", () => Response.json(answer({ standard: "v1" }))],
  ["a result with an unknown status", () => Response.json(answer({ results: [result({ status: "maybe" })] }))],
  ["a result with no target", () => Response.json(answer({ results: [result({ target: undefined })] }))],
  ["a result with a numeric reason", () => Response.json(answer({ results: [result({ reason: 1 })] }))],
  ["a result with no link field", () => Response.json(answer({ results: [result({ link: undefined })] }))],
  ["a result with no checkedAt", () => Response.json(answer({ results: [result({ checkedAt: null })] }))],
  ["one bad result among good ones", () => Response.json(answer({ results: [result(), 7] }))],
])("%s is the wrong shape", async (_name, make) => {
  stub(async () => make());
  await unavailable(env, "guardian-shape");
});
