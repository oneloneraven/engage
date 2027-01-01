import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  notifyAlphaRejected,
  notifyDown,
  notifyNew,
  notifyRecovered,
  notifyRelease,
  notifyTester,
  notifyTesterLeft,
  notifyTestersNotTold,
  removeOldNotifications,
} from "../src/notifications/notify.js";
import { getProduct } from "../src/registry.js";
import { refreshHealth } from "../src/signals/health.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv, notifications } from "./helpers.js";

const PUSH = "https://updates.push.services.mozilla.com/wpush/v2/";
const KEYS = {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
};
const MONITORS = "https://incidents.betterstack.com/api/v2/monitors";
const INCIDENTS = "https://incidents.betterstack.com/api/v5/incidents";

let env;
/** @type {{ url: string, body: any }[]} */
let sent;
let pushStatus;
/** @type {string | null} */
let monitor;

beforeEach(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  env = makeEnv({
    WEB_PUSH_KEY: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)),
    BETTER_STACK_TOKEN: "t",
    ADMIN_ACCESS_CHECK: "off",
    APP_ENV: "development",
  });
  sent = [];
  pushStatus = 201;
  monitor = "up";
  await baseEnv.DB.exec("DELETE FROM notifications");
  await baseEnv.DB.exec("DELETE FROM devices");
  await baseEnv.DB.exec("DELETE FROM audit_events");
  await baseEnv.DB.exec("DELETE FROM health_state");
  await baseEnv.DB.exec("UPDATE notification_settings SET enabled = 1");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    sent.push({ url, body: init?.body });
    if (url.startsWith(PUSH)) return new Response(null, { status: pushStatus });
    if (url.startsWith(MONITORS) && monitor === null) return new Response(null, { status: 500 });
    if (url.startsWith(MONITORS)) return Response.json({ data: [{ id: "1", attributes: { status: monitor } }] });
    if (url.startsWith(INCIDENTS)) return Response.json({ data: [] });
    return new Response("unexpected", { status: 599 });
  });
});
afterEach(() => vi.restoreAllMocks());

const product = async slug => /** @type {import("../src/registry.js").Product} */ (await getProduct(baseEnv, slug));
const rows = async table => (await baseEnv.DB.prepare(`SELECT * FROM ${table}`).all()).results;
const pushes = () => sent.filter(({ url }) => url.startsWith(PUSH));

const call = (method, path, body) =>
  worker.fetch(
    new Request(`https://engage.oneloneraven.com/api/notifications${path}`, {
      method,
      ...(body && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }),
    env,
    makeCtx(),
  );
const addBrowser = async (endpoint = `${PUSH}one`, name = "Firefox on Linux") =>
  (await (await call("POST", "/devices", { name, endpoint, ...KEYS })).json()).id;

describe("what's sent", () => {
  test("each kind records its title, product and page, and nothing else", async () => {
    const [cl, deaftly] = [await product("cl"), await product("deaftly")];
    await notifyNew(env, cl, { kind: "feedback", itemId: "I1" });
    await notifyRelease(env, cl, "R1");
    await notifyAlphaRejected(env, deaftly, "v1.2.0");
    await notifyDown(env, cl);
    await notifyRecovered(env, cl);
    await notifyTester(env, deaftly);
    await notifyTesterLeft(env, deaftly);
    await notifyTestersNotTold(env, deaftly, "v1.2.0");
    expect((await rows("notifications")).map(({ kind, title, body, path }) => [kind, title, body, path])).toEqual([
      ["messages", "New feedback", "Climbing Logbook", "/items/I1"],
      ["releases", "Release waiting", "Climbing Logbook", "/releases/R1"],
      ["releases", "Google rejected the Alpha", "Deaftly v1.2.0", "/deaftly"],
      ["health", "Something is down", "Climbing Logbook", "/climbing-logbook/health"],
      ["health", "Healthy again", "Climbing Logbook", "/climbing-logbook/health"],
      ["testers", "Tester to add", "Deaftly", "/deaftly/testers"],
      ["testers", "Tester to take off the list", "Deaftly", "/deaftly/testers"],
      ["testers", "New version email not sent to every tester", "Deaftly v1.2.0", "/deaftly/testers"],
    ]);
  });

  test("goes to every browser", async () => {
    await addBrowser(`${PUSH}one`);
    await addBrowser(`${PUSH}two`);
    await notifyRelease(env, await product("cl"), "R1");
    expect(
      pushes()
        .map(({ url }) => url)
        .sort(),
    ).toEqual([`${PUSH}one`, `${PUSH}two`]);
    expect(await notifications()).toEqual([
      { kind: "releases", title: "Release waiting", body: "Climbing Logbook", path: "/releases/R1" },
    ]);
    expect((await rows("devices")).every(({ reached_at }) => reached_at !== null)).toBe(true);
  });

  test("a kind that's turned off is neither recorded nor sent anywhere", async () => {
    await addBrowser();
    expect((await call("PUT", "/settings/releases", { on: false })).status).toBe(200);
    await notifyRelease(env, await product("cl"), "R1");
    expect(sent).toEqual([]);
    expect(await rows("notifications")).toEqual([]);
    await notifyTester(env, await product("deaftly"));
    expect(pushes()).toHaveLength(1);
  });

  test("a browser that can't be reached doesn't stop the others, or throw", async () => {
    await addBrowser(`${PUSH}one`);
    pushStatus = 500;
    await expect(notifyRelease(env, await product("cl"), "R1")).resolves.toBeUndefined();
    expect(await notifications()).toHaveLength(1);
    expect(await rows("devices")).toHaveLength(1);
  });

  test("a browser whose registration has ended is removed", async () => {
    const id = await addBrowser();
    pushStatus = 410;
    await notifyRelease(env, await product("cl"), "R1");
    expect(await rows("devices")).toEqual([]);
    expect((await rows("audit_events")).at(-1)).toMatchObject({
      actor: "system:push",
      action: "device.removed",
      target_id: id,
    });
  });

  test("the database failing is logged and doesn't throw", async () => {
    const broken = {
      ...env,
      DB: {
        prepare: () => {
          throw new Error("down");
        },
      },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const cl = await product("cl");
    await expect(notifyRelease(broken, cl, "R1")).resolves.toBeUndefined();
    expect(error.mock.calls.flat().join(" ")).toContain("notification.failed");
  });

  test("a setting that can't be read is logged and doesn't stop the notification", async () => {
    const DB = {
      prepare: sql => {
        if (sql.includes("notification_settings")) throw new Error("down");
        return baseEnv.DB.prepare(sql);
      },
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await notifyRelease({ ...env, DB }, await product("cl"), "R1");
    expect(error.mock.calls.flat().join(" ")).toContain("notification.failed");
    expect(await notifications()).toHaveLength(1);
  });

  test("is deleted after 30 days, and its id is never used again", async () => {
    const cl = await product("cl");
    await notifyRelease(env, cl, "R1");
    const [{ id }] = await rows("notifications");
    await removeOldNotifications(env, new Date(Date.now() + 29 * 86_400_000));
    expect(await rows("notifications")).toHaveLength(1);
    await removeOldNotifications(env, new Date(Date.now() + 31 * 86_400_000));
    expect(await rows("notifications")).toEqual([]);
    await notifyRelease(env, cl, "R2");
    expect((await rows("notifications"))[0].id).toBeGreaterThan(Number(id));
  });
});

describe("something going down", () => {
  const check = async status => {
    monitor = status;
    await refreshHealth(env, new Date());
  };
  const titles = async () => (await rows("notifications")).map(({ title }) => title);

  beforeEach(async () => {
    await baseEnv.DB.prepare("UPDATE products SET health_sources = ? WHERE slug = 'cl'")
      .bind(JSON.stringify({ betterStack: { monitors: [{ id: "1", name: "App", url: "https://uptime.example/1" }] } }))
      .run();
  });

  test("is said once, and once more when it's healthy", async () => {
    for (const status of ["up", "down", "down", "up", "up"]) await check(status);
    expect(await titles()).toEqual(["Something is down", "Healthy again"]);
  });

  test("isn't ended by recovering, or by a monitor that can't be reached", async () => {
    for (const status of ["down", "validating", null, "down"]) await check(status);
    expect(await titles()).toEqual(["Something is down"]);
    await check("up");
    expect(await titles()).toEqual(["Something is down", "Healthy again"]);
  });

  test("says nothing about a product that's only degraded or unknown", async () => {
    for (const status of ["up", "validating", "up", null, "up"]) await check(status);
    expect(await titles()).toEqual([]);
  });
});

describe("the Notifications page's API", () => {
  test("lists the settings, the devices and the key to register with, but not how to reach a device", async () => {
    const id = await addBrowser();
    const body = await (await call("GET", "")).json();
    expect(body.settings).toEqual({ releases: true, health: true, messages: true, testers: true });
    expect(body.devices).toEqual([
      { id, type: "browser", name: "Firefox on Linux", addedAt: expect.any(String), reachedAt: null },
    ]);
    expect(body.pushKey).toMatch(/^[\w-]{87}$/);
  });

  test("registering the same browser again keeps one device", async () => {
    expect(await addBrowser()).toBe(await addBrowser());
    expect(await rows("devices")).toHaveLength(1);
    expect((await rows("audit_events")).filter(({ action }) => action === "device.added")).toHaveLength(1);
  });

  test.each([
    ["another push service", { endpoint: "https://fcm.googleapis.com/fcm/send/x" }],
    ["keys that aren't a browser's", { auth: "AAAA" }],
  ])("refuses %s", async (_, change) => {
    const response = await call("POST", "/devices", { name: "x", endpoint: `${PUSH}one`, ...KEYS, ...change });
    expect([response.status, await response.json()]).toEqual([400, { error: "browser-not-supported" }]);
    expect(await rows("devices")).toEqual([]);
  });

  test("a removed device gets nothing more", async () => {
    const id = await addBrowser();
    expect((await call("DELETE", `/devices/${id}`)).status).toBe(200);
    await notifyRelease(env, await product("cl"), "R1");
    expect(pushes()).toEqual([]);
    expect((await rows("audit_events")).map(({ action }) => action)).toEqual(["device.added", "device.removed"]);
    expect((await call("DELETE", `/devices/${id}`)).status).toBe(404);
  });

  test("a test goes to that device only, and says when it couldn't be sent", async () => {
    const id = await addBrowser(`${PUSH}one`);
    await addBrowser(`${PUSH}two`);
    expect((await call("POST", `/devices/${id}/test`)).status).toBe(200);
    expect(pushes().map(({ url }) => url)).toEqual([`${PUSH}one`]);
    expect(await rows("notifications")).toEqual([]);
    pushStatus = 500;
    expect((await call("POST", `/devices/${id}/test`)).status).toBe(502);
    pushStatus = 410;
    expect((await call("POST", `/devices/${id}/test`)).status).toBe(410);
    expect((await call("POST", `/devices/${id}/test`)).status).toBe(404);
  });

  test("a setting that doesn't exist is Not found", async () => {
    expect((await call("PUT", "/settings/everything", { on: false })).status).toBe(404);
  });
});
