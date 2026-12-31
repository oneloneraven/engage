import { env as bindings } from "cloudflare:test";
import { afterEach, expect, test, vi } from "vitest";
import worker from "../src/worker.js";

const env = {
  APP_ENV: "production",
  RELEASE_VERSION: "v1.2.3",
  ADMIN_HOST: "engage.oneloneraven.com",
  PUBLIC_HOST: "engage-api.oneloneraven.com",
  ACCESS_TEAM_DOMAIN: "oneloneraven.cloudflareaccess.com",
  ACCESS_AUD: "",
  ASSETS: { fetch: async () => new Response("asset") },
};

afterEach(() => vi.restoreAllMocks());

/** @param {string} url */
const get = url => worker.fetch(new Request(url), env);

test("health answers on every host, uncached", async () => {
  for (const host of ["engage.oneloneraven.com", "engage-api.oneloneraven.com", "pr-1-engage-preview.example.dev"]) {
    const response = await get(`https://${host}/api/health`);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, environment: "production", version: "v1.2.3" });
  }
});

test("the admin host refuses its API and its pages without a verified Access token", async () => {
  expect((await get("https://engage.oneloneraven.com/api/items")).status).toBe(403);
  expect((await get("https://engage.oneloneraven.com/")).status).toBe(403);
});

test("the public host never serves admin paths or pages", async () => {
  expect((await get("https://engage-api.oneloneraven.com/api/items")).status).toBe(404);
  expect((await get("https://engage-api.oneloneraven.com/")).status).toBe(404);
});

test("the admin host never serves public paths", async () => {
  const local = { ...env, APP_ENV: "e2e", ADMIN_HOST: "localhost", ADMIN_ACCESS_CHECK: "off" };
  expect((await worker.fetch(new Request("https://localhost/v1/testimonials/cl"), local)).status).toBe(404);
  expect(await (await worker.fetch(new Request("https://localhost/"), local)).text()).toBe("asset");
});

test("the app host refuses everything without the app's own token, and never serves public or service paths", async () => {
  const app = { ...env, APP_HOST: "engage-app.oneloneraven.com", ADMIN_ACCESS_CHECK: "off", APP_ENV: "e2e" };
  for (const path of ["/", "/api/items", "/v1/events", "/v1/releases/approved", "/v1/submissions"]) {
    const response = await worker.fetch(new Request(`https://engage-app.oneloneraven.com${path}`), app);
    expect(response.status, path).toBe(403);
  }
});

test("any other host gets nothing", async () => {
  expect((await get("https://other.example/")).status).toBe(404);
});

test("a missing script is missing, while any other address opens Engage", async () => {
  const page = { fetch: async () => new Response("page", { headers: { "Content-Type": "text/html; charset=utf-8" } }) };
  const local = { ...env, APP_ENV: "e2e", ADMIN_HOST: "localhost", ADMIN_ACCESS_CHECK: "off", ASSETS: page };
  const missing = await worker.fetch(new Request("https://localhost/assets/index-old.js"), local);
  expect(missing.status).toBe(404);
  expect(missing.headers.get("Cache-Control")).toBe("no-store");
  expect(await (await worker.fetch(new Request("https://localhost/releases/a"), local)).text()).toBe("page");
});

test("admin pages carry a policy that runs only Engage's own code and frames only its own documents", async () => {
  const local = { ...env, APP_ENV: "e2e", ADMIN_HOST: "localhost", ADMIN_ACCESS_CHECK: "off" };
  const response = await worker.fetch(new Request("https://localhost/items/a"), local);
  expect(response.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(await response.text()).toBe("asset");
});

test("each request is logged and measured by its route template, never its path", async () => {
  const logged = vi.spyOn(console, "log").mockImplementation(() => {});
  const REQUESTS = { writeDataPoint: vi.fn() };
  const local = { ...env, APP_ENV: "e2e", ADMIN_HOST: "localhost", ADMIN_ACCESS_CHECK: "off", REQUESTS };
  await worker.fetch(new Request("https://engage-api.oneloneraven.com/v1/testimonials/climbing-logbook"), {
    ...bindings,
    ...env,
    REQUESTS,
  });
  await worker.fetch(new Request("https://localhost/api/items/item-123/replies"), local);
  const lines = logged.mock.calls.map(([line]) => JSON.parse(line));
  expect(lines.map(line => line.route)).toEqual(["/v1/testimonials/:product", "admin /api/items/:param/replies"]);
  const points = REQUESTS.writeDataPoint.mock.calls.map(([point]) => point);
  expect(points.map(point => point.blobs[0])).toEqual(["/v1/testimonials/:product", "admin /api/items/:param/replies"]);
  expect(JSON.stringify([lines, points])).not.toMatch(/climbing-logbook|item-123/);
});
