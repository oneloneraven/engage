import { env as baseEnv, evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sendToPhones } from "../src/notifications/devices.js";
import { notifyRelease } from "../src/notifications/notify.js";
import { getProduct } from "../src/registry.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv, makeLimiter } from "./helpers.js";

let env;
let product;
const open = [];

beforeEach(async () => {
  env = makeEnv({ DEVICE_LIMITER: makeLimiter(), ADMIN_ACCESS_CHECK: "off", APP_ENV: "development" });
  product = await getProduct(baseEnv, "cl");
  for (const table of ["notifications", "devices", "audit_events"]) await baseEnv.DB.exec(`DELETE FROM ${table}`);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
});
afterEach(() => {
  for (const socket of open.splice(0)) socket.close();
  vi.restoreAllMocks();
});

const api = async (method, path, body) => {
  const init = { method, ...(body && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) };
  const response = await worker.fetch(new Request(`https://engage.oneloneraven.com${path}`, init), env, makeCtx());
  return { status: response.status, body: await response.json() };
};
const addPhone = async (name = "OnePlus 13") => (await api("POST", "/api/notifications/phones", { name })).body;
const connect = (key, after = 0, headers = {}) =>
  worker.fetch(
    new Request(`https://engage-api.oneloneraven.com/v1/devices/connect?after=${after}`, {
      headers: { Upgrade: "websocket", ...(key && { Authorization: `Bearer ${key}` }), ...headers },
    }),
    env,
    makeCtx(),
  );

/** A phone's end of the connection, with everything it's been sent. */
async function phone(key, after) {
  const { status, webSocket } = await connect(key, after);
  expect(status).toBe(101);
  const got = [];
  const closed = [];
  webSocket.addEventListener("message", ({ data }) => void got.push(data === "pong" ? data : JSON.parse(data)));
  webSocket.addEventListener("close", ({ code }) => void closed.push(code));
  webSocket.accept();
  open.push(webSocket);
  return { got, closed, socket: webSocket };
}
const release = id => notifyRelease(env, product, id);
const paths = got => got.map(({ path }) => path);
const settle = () => new Promise(done => setTimeout(done, 50));

describe("a phone's connection", () => {
  test("gets each notification as it happens, with no more than its time, title, product and page", async () => {
    const { key, after } = await addPhone();
    const { got } = await phone(key, after);
    await release("R1");
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(got).toEqual([
      {
        id: expect.any(Number),
        at: expect.any(String),
        title: "Release waiting",
        body: "Climbing Logbook",
        path: "/releases/R1",
      },
    ]);
  });

  test("a new phone isn't sent what happened before it was added", async () => {
    await release("R1");
    const { key, after } = await addPhone();
    const { got } = await phone(key, after);
    await release("R2");
    await vi.waitFor(() => expect(paths(got)).toEqual(["/releases/R2"]));
  });

  test("gets what it missed when it comes back, in order and once", async () => {
    const { key, after } = await addPhone();
    const first = await phone(key, after);
    await release("R1");
    await vi.waitFor(() => expect(first.got).toHaveLength(1));
    first.socket.close();
    await release("R2");
    await release("R3");
    const second = await phone(key, first.got[0].id);
    await Promise.all([release("R4"), release("R5")]);
    await vi.waitFor(() => expect(second.got).toHaveLength(4));
    await settle();
    expect(paths(second.got).slice(0, 2)).toEqual(["/releases/R2", "/releases/R3"]);
    expect(paths(second.got).slice(2).sort()).toEqual(["/releases/R4", "/releases/R5"]);
    const ids = second.got.map(({ id }) => id);
    expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
  });

  test("is told how many it missed when there are more than 20, then carries on", async () => {
    const { key, after } = await addPhone();
    for (let i = 0; i < 20; i++) await release(`A${i}`);
    const few = await phone(key, after);
    await vi.waitFor(() => expect(few.got).toHaveLength(20));
    await release("A20");
    const many = await phone(key, after);
    await vi.waitFor(() => expect(many.got).toEqual([{ id: expect.any(Number), missed: 21 }]));
    await release("B1");
    await vi.waitFor(() => expect(paths(many.got)).toEqual([undefined, "/releases/B1"]));
  });

  test("still gets notifications after Engage's side has slept", async () => {
    const { key, after } = await addPhone();
    const { got } = await phone(key, after);
    await release("R1");
    await vi.waitFor(() => expect(got).toHaveLength(1));
    await evictDurableObject(env.PHONES.getByName("phones"));
    await release("R2");
    await vi.waitFor(() => expect(paths(got)).toEqual(["/releases/R1", "/releases/R2"]));
  });

  test("a second connection takes over from the first", async () => {
    const { key, after } = await addPhone();
    const first = await phone(key, after);
    const second = await phone(key, after);
    await vi.waitFor(() => expect(first.closed).toEqual([4000]));
    await release("R1");
    await vi.waitFor(() => expect(second.got).toHaveLength(1));
    expect(first.got).toEqual([]);
  });

  test("answers a check, ignores anything else, and shows when the phone was last reached", async () => {
    const { key, after, id } = await addPhone();
    const devices = async () => (await api("GET", "/api/notifications")).body.devices;
    expect(await devices()).toEqual([
      { id, type: "phone", name: "OnePlus 13", addedAt: expect.any(String), reachedAt: null },
    ]);
    const { got, socket } = await phone(key, after);
    const [{ reachedAt: connectedAt }] = await devices();
    expect(Date.parse(connectedAt)).toBeGreaterThan(Date.now() - 5000);
    await settle();
    socket.send("anything");
    socket.send("ping");
    await vi.waitFor(() => expect(got).toEqual(["pong"]));
    expect(Date.parse((await devices())[0].reachedAt)).toBeGreaterThan(Date.parse(connectedAt));
  });
});

describe("a phone's key", () => {
  test("is kept only as a hash, and never listed", async () => {
    const { key } = await addPhone();
    expect(key).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify((await baseEnv.DB.prepare("SELECT * FROM devices").all()).results)).not.toContain(key);
    expect(JSON.stringify((await api("GET", "/api/notifications")).body)).not.toContain("hash");
  });

  test.each([
    ["no key", () => connect(null), 401],
    ["a key nobody has", () => connect("A".repeat(43)), 401],
    ["something that isn't a key", () => connect("' OR 1=1 --"), 401],
    ["no idea what it last had", async () => connect((await addPhone()).key, "x"), 400],
    ["an ordinary request", async () => connect((await addPhone()).key, 0, { Upgrade: "" }), 426],
  ])("refuses %s", async (_, attempt, status) => {
    expect((await attempt()).status).toBe(status);
  });

  test("attempts are limited by address before anything is looked up", async () => {
    const { key } = await addPhone();
    env.DEVICE_LIMITER = makeLimiter(false);
    expect((await connect(key, 0, { "CF-Connecting-IP": "192.0.2.1" })).status).toBe(429);
    expect(env.DEVICE_LIMITER.keys).toEqual(["device:192.0.2.1"]);
  });

  test("works on the public host only", async () => {
    const { key } = await addPhone();
    const request = new Request("https://engage.oneloneraven.com/v1/devices/connect?after=0", {
      headers: { Upgrade: "websocket", Authorization: `Bearer ${key}` },
    });
    expect((await worker.fetch(request, env, makeCtx())).status).toBe(404);
  });
});

describe("when the connections can't be reached", () => {
  const failing = () => ({
    getByName: () => new Proxy({}, { get: () => () => Promise.reject(new Error("restarting")) }),
  });

  test("the Notifications page still lists the phone, and it can be removed", async () => {
    const { id } = await addPhone();
    env.PHONES = failing();
    expect((await api("GET", "/api/notifications")).body.devices).toEqual([expect.objectContaining({ id })]);
    expect((await api("DELETE", `/api/notifications/devices/${id}`)).status).toBe(200);
    const { results } = await baseEnv.DB.prepare("SELECT action FROM audit_events ORDER BY rowid").all();
    expect(results.map(({ action }) => action)).toEqual(["device.added", "device.removed"]);
  });

  test("a notification goes within five minutes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { key, after } = await addPhone();
    const { got } = await phone(key, after);
    await settle();
    const { PHONES } = env;
    env.PHONES = failing();
    await release("R1");
    env.PHONES = PHONES;
    expect(got).toEqual([]);
    await sendToPhones(env);
    await vi.waitFor(() => expect(paths(got)).toEqual(["/releases/R1"]));
  });
});

describe("removing a phone", () => {
  test("closes its connection, and its key stops working", async () => {
    const { key, after, id } = await addPhone();
    const { got, closed } = await phone(key, after);
    expect((await api("DELETE", `/api/notifications/devices/${id}`)).status).toBe(200);
    await vi.waitFor(() => expect(closed).toEqual([4001]));
    await release("R1");
    expect((await connect(key)).status).toBe(401);
    expect(got).toEqual([]);
  });

  test("a connection that outlived its phone is closed instead of sent anything", async () => {
    const { key, after } = await addPhone();
    await addPhone("Another");
    const { got, closed } = await phone(key, after);
    await settle();
    await baseEnv.DB.exec("DELETE FROM devices WHERE name = 'OnePlus 13'");
    await release("R1");
    await vi.waitFor(() => expect(closed).toEqual([4001]));
    expect(got).toEqual([]);
  });
});

test("a test goes to that phone only, and says when it isn't connected", async () => {
  const one = await addPhone("One");
  const two = await addPhone("Two");
  const first = await phone(one.key, one.after);
  const second = await phone(two.key, two.after);
  expect((await api("POST", `/api/notifications/devices/${one.id}/test`)).status).toBe(200);
  await vi.waitFor(() => expect(first.got).toEqual([expect.objectContaining({ id: 0, title: "Test from Engage" })]));
  expect(second.got).toEqual([]);
  second.socket.close();
  await settle();
  expect(await api("POST", `/api/notifications/devices/${two.id}/test`)).toEqual({
    status: 409,
    body: { error: "phone-not-connected" },
  });
});
