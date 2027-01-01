import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { confirmEmail } from "../src/testers/emails.js";
import { listTesters, removeUnconfirmed } from "../src/testers/store.js";
import { readTesterToken, testerToken } from "../src/testers/tokens.js";
import worker from "../src/worker.js";
import { makeCtx, makeEnv, makeLimiter, notifications, stubFetch } from "./helpers.js";

const API = "https://engage-api.oneloneraven.com";
const ALPHA = "https://deaftly.com/alpha";
const GOOGLE = "alex@example.com";
const DAY = 86_400_000;

/** @type {any[]} */
let sent;

const testEnv = (overrides = {}) =>
  makeEnv({
    PUBLIC_HOST: "engage-api.oneloneraven.com",
    REPLY_ADDRESS_SECRET: "test-secret",
    EMAIL: { send: async message => void sent.push(message) },
    ...overrides,
  });

/** @param {string} path @param {Record<string, string>} fields @param {object} [overrides] */
async function post(path, fields, overrides) {
  const ctx = makeCtx();
  const response = await worker.fetch(
    new Request(`${API}${path}`, { method: "POST", body: new URLSearchParams(fields) }),
    testEnv(overrides),
    ctx,
  );
  await ctx.settled();
  return response;
}

const signUp = (fields = {}, overrides = {}) =>
  post(
    "/v1/testers",
    { product: "deaftly", googleEmail: GOOGLE, contactEmail: "", hpx: "", "cf-turnstile-response": "good", ...fields },
    overrides,
  );

/** @param {"confirm" | "leave"} purpose @param {any} email */
const follow = (purpose, email) => {
  const token = new RegExp(`${ALPHA}/${purpose}/#([^)]+)\\)`).exec(email.text)?.[1] ?? "";
  return post(`/v1/testers/${purpose}`, { product: "deaftly", token });
};

const rows = async () => (await baseEnv.DB.prepare("SELECT * FROM testers ORDER BY created_at, id").all()).results;
const location = response => response.headers.get("Location");

beforeEach(async () => {
  sent = [];
  stubFetch({ turnstileHostname: "deaftly.com" });
  await baseEnv.DB.exec("DELETE FROM testers");
  await baseEnv.DB.exec("DELETE FROM notifications");
  await baseEnv.DB.exec("DELETE FROM audit_events");
});
afterEach(() => vi.restoreAllMocks());

test("a sign-up is stored unconfirmed and emailed a link to confirm it, without a ping", async () => {
  const response = await signUp();
  expect(response.status).toBe(303);
  expect(location(response)).toBe(`${ALPHA}/thanks/`);
  expect(await rows()).toMatchObject([
    { product: "deaftly", google_email: GOOGLE, contact_email: null, confirmed_at: null },
  ]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: { email: "hello@deaftly.com", name: "Deaftly" },
    to: GOOGLE,
    subject: "Confirm you want to test Deaftly",
  });
  expect(await notifications()).toEqual([]);
});

test("the email goes to the other address when one is given", async () => {
  await signUp({ contactEmail: "other@example.org" });
  expect(sent.map(message => message.to)).toEqual(["other@example.org"]);
});

test("following the link confirms the sign-up, pings without saying who, and doing it again changes nothing", async () => {
  await signUp();
  for (let i = 0; i < 2; i++) expect(location(await follow("confirm", sent[0]))).toBe(`${ALPHA}/confirmed/`);
  expect((await listTesters(testEnv(), "deaftly")).toAdd).toMatchObject([{ googleEmail: GOOGLE, contactEmail: null }]);
  expect(await notifications()).toEqual([
    { kind: "testers", title: "Tester to add", body: "Deaftly", path: "/deaftly/testers" },
  ]);
});

test("signing up again as a tester sends the same email, so nobody learns who is one, and changes nothing", async () => {
  await signUp();
  await follow("confirm", sent[0]);
  const again = await signUp({ googleEmail: GOOGLE.toUpperCase(), contactEmail: "nosy@example.org" });
  expect([again.status, location(again)]).toEqual([303, `${ALPHA}/thanks/`]);
  expect([sent[1].to, sent[1].subject]).toEqual(["nosy@example.org", sent[0].subject]);
  expect(location(await follow("confirm", sent[1]))).toBe(`${ALPHA}/confirmed/`);
  expect(await listTesters(testEnv(), "deaftly")).toMatchObject({
    toAdd: [{ googleEmail: GOOGLE, contactEmail: null }],
    unconfirmed: 0,
  });
  expect(await notifications()).toHaveLength(1);
});

test("someone else's sign-up with your address can't remove yours, or say whether you're a tester", async () => {
  const leaveAsStranger = async () => {
    await signUp({ contactEmail: "nosy@example.org" });
    return location(await follow("leave", sent.at(-1)));
  };
  const before = await leaveAsStranger();
  await signUp();
  await follow("confirm", sent.at(-1));
  expect(await leaveAsStranger()).toBe(before);
  expect(before).toBe(`${ALPHA}/expired/`);
  expect((await listTesters(testEnv(), "deaftly")).toAdd).toHaveLength(1);
});

test("one inbox gets at most three confirmation emails a day, however its address is written", async () => {
  const written = ["target@gmail.com", "t.arget+1@gmail.com", "Target+2@googlemail.com", "tar.get@gmail.com"];
  for (const [i, contactEmail] of written.entries()) await signUp({ googleEmail: `a${i}@example.com`, contactEmail });
  await signUp({ googleEmail: "target@gmail.com" });
  expect(sent).toHaveLength(3);
  await signUp({ googleEmail: "tar.get@example.org" });
  await signUp({ googleEmail: "target@example.org" });
  expect(sent).toHaveLength(5);
});

test("confirming and leaving doesn't reset how many emails another inbox can get", async () => {
  const toTarget = () => signUp({ contactEmail: "target@example.org" });
  for (let i = 0; i < 3; i++) await toTarget();
  await signUp();
  await follow("confirm", sent[3]);
  expect(location(await follow("leave", sent[3]))).toBe(`${ALPHA}/left/`);
  await toTarget();
  expect(sent).toHaveLength(4);
});

test("the Google account's own inbox can remove a sign-up someone else confirmed for it", async () => {
  await signUp({ contactEmail: "nosy@example.org" });
  await follow("confirm", sent[0]);
  await signUp();
  expect(location(await follow("leave", sent[1]))).toBe(`${ALPHA}/left/`);
  expect((await listTesters(testEnv(), "deaftly")).toAdd).toEqual([]);
});

test("the leave link in any of someone's emails takes them off the list", async () => {
  await signUp({ contactEmail: "me@example.org" });
  await signUp({ contactEmail: "me@example.org" });
  await follow("confirm", sent[1]);
  expect(location(await follow("leave", sent[0]))).toBe(`${ALPHA}/left/`);
  expect(await rows()).toEqual([]);
});

test("a leave link whose sign-up has gone doesn't claim they've left", async () => {
  await signUp();
  await follow("confirm", sent[0]);
  expect(location(await follow("leave", sent[0]))).toBe(`${ALPHA}/left/`);
  expect(location(await follow("leave", sent[0]))).toBe(`${ALPHA}/expired/`);
});

test("the audit log says a tester confirmed and left, never their address", async () => {
  await signUp();
  await follow("confirm", sent[0]);
  await follow("leave", sent[0]);
  const { results } = await baseEnv.DB.prepare("SELECT * FROM audit_events ORDER BY id").all();
  expect(results.map(event => event.action)).toEqual(["tester.confirmed", "tester.left"]);
  expect(JSON.stringify(results)).not.toContain("example.com");
});

test("a leave link can't confirm, and a wrong or missing token goes to the expired page", async () => {
  await signUp();
  const [{ id }] = await rows();
  const leave = await testerToken("test-secret", "leave", String(id));
  expect(await readTesterToken("test-secret", "confirm", leave)).toBeNull();
  for (const token of [leave, "", "nonsense", `${leave.slice(0, -1)}x`]) {
    expect(location(await post("/v1/testers/confirm", { product: "deaftly", token }))).toBe(`${ALPHA}/expired/`);
  }
  expect(await rows()).toMatchObject([{ confirmed_at: null }]);
});

test("a sign-up not confirmed within 7 days can't be confirmed, and the daily job deletes it but keeps testers", async () => {
  const eightDaysAgo = new Date(Date.now() - 8 * DAY).toISOString();
  await signUp();
  await signUp({ googleEmail: "kept@example.com" });
  await follow("confirm", sent[1]);
  await signUp({ googleEmail: "recent@example.com" });
  await baseEnv.DB.prepare("UPDATE testers SET created_at = ? WHERE google_email IN (?, 'kept@example.com')")
    .bind(eightDaysAgo, GOOGLE)
    .run();
  expect(location(await follow("confirm", sent[0]))).toBe(`${ALPHA}/expired/`);
  await removeUnconfirmed(testEnv(), new Date());
  expect((await rows()).map(row => row.google_email).sort()).toEqual(["kept@example.com", "recent@example.com"]);
});

test("a filled honeypot gets the usual answer and nothing else happens", async () => {
  const response = await signUp({ hpx: "bot" });
  expect(location(response)).toBe(`${ALPHA}/thanks/`);
  expect(sent).toEqual([]);
  expect(await rows()).toEqual([]);
});

test.each([
  ["a failed bot check", { "cf-turnstile-response": "bad" }, "verification-failed"],
  ["no bot check", { "cf-turnstile-response": "" }, "verification-failed"],
  ["a bad address", { googleEmail: "not an address" }, "invalid-submission"],
  ["no address", { googleEmail: "" }, "invalid-submission"],
  ["a product with no testers", { product: "cl" }, "invalid-submission"],
  ["an unknown product", { product: "nope" }, "invalid-submission"],
])("%s is refused without repeating what was sent", async (_name, fields, error) => {
  const response = await signUp(fields);
  expect(response.status).toBe(400);
  const text = await response.text();
  expect(JSON.parse(text).error).toBe(error);
  expect(text).not.toContain(GOOGLE);
  expect(await rows()).toEqual([]);
});

test("each form is rate limited, takes only a posted form, and refuses an oversized one", async () => {
  for (const path of ["/v1/testers", "/v1/testers/confirm", "/v1/testers/leave"]) {
    expect((await post(path, {}, { INTAKE_WEB_LIMITER: makeLimiter(false) })).status).toBe(429);
    expect((await post(path, { token: "x".repeat(17_000) })).status).toBe(413);
    const asJson = new Request(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect((await worker.fetch(asJson, testEnv(), makeCtx())).status).toBe(415);
    expect((await worker.fetch(new Request(`${API}${path}`), testEnv(), makeCtx())).status).toBe(404);
  }
});

test("when the email can't be sent the sign-up is dropped, so they can try again", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = { send: async () => Promise.reject(Object.assign(new Error(GOOGLE), { code: "E_DELIVERY_FAILED" })) };
  expect((await signUp({}, { EMAIL: failing })).status).toBe(303);
  expect(await rows()).toEqual([]);
  const logged = JSON.stringify(log.mock.calls);
  expect(logged).toContain("E_DELIVERY_FAILED");
  expect(logged).not.toContain(GOOGLE);
});

test("links are escaped in the HTML and follow their words in the plain text", () => {
  const { html, text } = confirmEmail({ confirmUrl: 'https://x.test/#"><b>', leaveUrl: "https://x.test/leave" });
  expect(html).toContain('href="https://x.test/#&quot;&gt;&lt;b&gt;"');
  expect(html).not.toContain("<b>");
  expect(text).toContain("Leave here (https://x.test/leave)");
});

const admin = async (method, path, body, overrides = {}) => {
  const env = testEnv({
    APP_ENV: "e2e",
    ADMIN_HOST: "localhost",
    ADMIN_ACCESS_CHECK: "off",
    ASSETS: { fetch: async () => new Response("asset") },
    ...overrides,
  });
  const init = body
    ? {
        method,
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", Origin: "https://localhost" },
      }
    : { method };
  return worker.fetch(new Request(`https://localhost${path}`, init), env, makeCtx());
};

test("the owner sees confirmed testers and how many haven't confirmed, and can delete them all", async () => {
  await signUp();
  await follow("confirm", sent[0]);
  await signUp({ googleEmail: "waiting@example.com" });
  const body = await (await admin("GET", "/api/products/deaftly/testers")).json();
  expect(body).toMatchObject({ toAdd: [{ googleEmail: GOOGLE }], testers: [], unconfirmed: 1 });
  expect(JSON.stringify(body)).not.toContain("waiting@example.com");
  expect((await admin("DELETE", "/api/products/deaftly/testers")).status).toBe(200);
  expect(await rows()).toEqual([]);
});

test("test emails go only to the owner, with links that confirm nobody", async () => {
  expect((await admin("POST", "/api/products/deaftly/testers/test-emails")).status).toBe(200);
  expect(sent.map(message => message.to)).toEqual(Array(3).fill("dev@localhost"));
  expect(sent.map(message => message.subject)).toEqual([
    "Confirm you want to test Deaftly",
    "You're in: join the Deaftly Alpha",
    "Deaftly 1.0.0 is ready to test",
  ]);
  expect(location(await follow("confirm", sent[0]))).toBe(`${ALPHA}/expired/`);
});

test("each email carries the wordmark it shows, so opening one loads nothing from the internet", async () => {
  await admin("POST", "/api/products/deaftly/testers/test-emails");
  expect(sent).toHaveLength(3);
  for (const { html, attachments } of sent) {
    expect(attachments).toMatchObject([{ type: "image/png", disposition: "inline" }]);
    expect([...attachments[0].content.slice(1, 4)]).toEqual([..."PNG"].map(char => char.charCodeAt(0)));
    const loaded = [...html.matchAll(/(?:src="|url\()([^")]+)/g)].map(match => match[1]);
    expect(loaded).toEqual([`cid:${attachments[0].contentId}`]);
  }
});

const lists = () => listTesters(testEnv(), "deaftly");
const markAdded = (ids, overrides) => admin("POST", "/api/products/deaftly/testers/added", { ids }, overrides);

const addTester = async (fields = {}) => {
  await signUp(fields);
  await follow("confirm", sent.at(-1));
  const { id } = (await lists()).toAdd[0];
  expect(await (await markAdded([id])).json()).toEqual({ invited: 1, failed: 0 });
  return id;
};

test("marking someone as added invites them once, with the link to join on Google Play", async () => {
  const id = await addTester({ contactEmail: "me@example.org" });
  expect(sent[1]).toMatchObject({ to: "me@example.org", subject: "You're in: join the Deaftly Alpha" });
  expect(sent[1].text).toContain("https://play.google.com/apps/testing/com.oneloneraven.deaftly");
  expect(sent[1].html).toContain('href="https://play.google.com/apps/testing/com.oneloneraven.deaftly"');
  expect(await (await markAdded([id])).json()).toEqual({ invited: 0, failed: 0 });
  expect(sent).toHaveLength(2);
  expect(await lists()).toMatchObject({ toAdd: [], testers: [{ id }] });
});

test("someone who hasn't confirmed can't be marked as added", async () => {
  await signUp();
  const [{ id }] = await rows();
  expect(await (await markAdded([String(id)])).json()).toEqual({ invited: 0, failed: 0 });
  expect(sent).toHaveLength(1);
});

test("when an invitation can't be sent, that person stays to be added and the others are invited", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const googleEmail of ["a@example.com", "b@example.com"]) {
    await signUp({ googleEmail });
    await follow("confirm", sent.at(-1));
  }
  const EMAIL = {
    send: async message => (message.to === "a@example.com" ? Promise.reject(new Error("no")) : undefined),
  };
  const ids = (await lists()).toAdd.map(tester => tester.id);
  expect(await (await markAdded(ids, { EMAIL })).json()).toEqual({ invited: 1, failed: 1 });
  expect(await lists()).toMatchObject({
    toAdd: [{ googleEmail: "a@example.com" }],
    testers: [{ googleEmail: "b@example.com" }],
  });
});

test("an added tester who leaves is kept only as an address to take off, then deleted", async () => {
  const id = await addTester({ contactEmail: "me@example.org" });
  for (let i = 0; i < 2; i++) expect(location(await follow("leave", sent[1]))).toBe(`${ALPHA}/left/`);
  expect(await lists()).toEqual({ toAdd: [], toTakeOff: [{ id, googleEmail: GOOGLE }], testers: [], unconfirmed: 0 });
  expect(await rows()).toMatchObject([{ contact_email: null, inbox: "" }]);
  expect(await notifications()).toEqual([
    { kind: "testers", title: "Tester to add", body: "Deaftly", path: "/deaftly/testers" },
    { kind: "testers", title: "Tester to take off the list", body: "Deaftly", path: "/deaftly/testers" },
  ]);
  expect(location(await follow("confirm", sent[0]))).toBe(`${ALPHA}/expired/`);
  expect((await admin("POST", "/api/products/deaftly/testers/taken-off", { ids: [id] })).status).toBe(200);
  expect(await rows()).toEqual([]);
});

test("someone on the store's list has to be taken off it even if their invitation failed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await signUp();
  await follow("confirm", sent[0]);
  const { id } = (await lists()).toAdd[0];
  await markAdded([id], { EMAIL: { send: () => Promise.reject(new Error("no")) } });
  await follow("leave", sent[0]);
  expect(await lists()).toMatchObject({ toAdd: [], toTakeOff: [{ googleEmail: GOOGLE }] });
});

test("someone who comes back and leaves again before being taken off still has to be", async () => {
  await addTester();
  await follow("leave", sent[1]);
  await signUp();
  await follow("confirm", sent[2]);
  await follow("leave", sent[2]);
  expect(await lists()).toMatchObject({ toAdd: [], toTakeOff: [{ googleEmail: GOOGLE }] });
});

test("taking off can't delete someone who hasn't left", async () => {
  const id = await addTester();
  await admin("POST", "/api/products/deaftly/testers/taken-off", { ids: [id] });
  expect((await lists()).testers).toHaveLength(1);
});

test("someone who left can come back, and is only to be added", async () => {
  await addTester();
  await follow("leave", sent[1]);
  await signUp();
  await follow("confirm", sent[2]);
  expect(await lists()).toMatchObject({ toAdd: [{ googleEmail: GOOGLE }], toTakeOff: [], testers: [] });
});

test("a product that takes no testers has no testers page to read", async () => {
  expect((await admin("GET", "/api/products/climbing-logbook/testers")).status).toBe(404);
});
