import { env as baseEnv } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { readZipText } from "../src/lib/zip.js";
import { newVersionEmail } from "../src/testers/emails.js";
import { tellTesters } from "../src/testers/new-version.js";
import { DISCORD_URL, makeEnv } from "./helpers.js";

// The archive GitHub served for v1.33.13, which has two changes.
const REAL_ARCHIVE =
  "UEsDBBQACAAIAEWVmF0AAAAAAAAAAAAAAAAKAAAAYWxwaGEuanNvbk2PsWrDQBBEe33FcLURFtepC6RJnyYEF5u7lSV02hW3Kzsi5N+DHAhp3wy8ma8GCE7X0CPcujbGtovhdMCkmUOP7hzjuYu/aCS5soUe7w0AhDfdKpyXtZCzgSTD6MYZaSQ3UGWI3vFBaeaMbYUrfGSkoluGStlxH1nwJLnqlJFIwJLqvvrRW1q8juQQ5mwgWKrMgqJphgr2w76OKtw+JgPhZfhHUTcx6ObQAQsvWg/dVBjPTIOXHZUpG5w/HVpRJnMWO/3Fkz3mFzZDmWYu+3EgFTVuQwNcmu8fUEsHCKaraXXaAAAAQAEAAFBLAQItAxQACAAIAEWVmF2mq2l12gAAAEABAAAKAAAAAAAAAAAAIACkgQAAAABhbHBoYS5qc29uUEsFBgAAAAABAAEAOAAAABIBAAAAAA==";
const VERSION = "v1.33.13";
const LIVE = new Date("2026-12-24T19:00:00.000Z");
const HOUR = 3_600_000;
const STORAGE = "https://storage.example/alpha.zip?sig=abc";
const RUN = "/repos/oneloneraven/deaftly/actions/runs/7/artifacts?name=alpha-release";

/** @type {string} */
let pem;
/** @type {any[]} */
let sent;
/** @type {{ url: string, auth: string | null, body: any }[]} */
let calls;
/** @type {Record<string, () => Response>} */
let answers;

const bytes = (/** @type {string} */ base64) => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

/** An archive holding alpha.json as it is, uncompressed. */
function archiveOf(/** @type {unknown} */ value) {
  const name = new TextEncoder().encode("alpha.json");
  const data = new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  const archive = new Uint8Array(30 + name.length + data.length + 46 + name.length + 22);
  const view = new DataView(archive.buffer);
  const entry = 30 + name.length + data.length;
  const end = entry + 46 + name.length;
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(26, name.length, true);
  archive.set(name, 30);
  archive.set(data, 30 + name.length);
  view.setUint32(entry, 0x02014b50, true);
  view.setUint32(entry + 20, data.length, true);
  view.setUint32(entry + 24, data.length, true);
  view.setUint16(entry + 28, name.length, true);
  archive.set(name, entry + 46);
  view.setUint32(end, 0x06054b50, true);
  view.setUint16(end + 10, 1, true);
  view.setUint32(end + 16, entry, true);
  return archive;
}

const testEnv = (overrides = {}) =>
  makeEnv({
    REPLY_ADDRESS_SECRET: "test-secret",
    PROMOTE_APP_CLIENT_ID: "Iv1.promote",
    PROMOTE_APP_PRIVATE_KEY: pem,
    EMAIL: { send: async (/** @type {any} */ message) => void sent.push(message) },
    ...overrides,
  });

const tell = (overrides = {}, now = LIVE) => tellTesters(testEnv(overrides), now);
const later = (/** @type {number} */ hours) => new Date(LIVE.getTime() + hours * HOUR);
const pings = () => calls.filter(call => call.url === DISCORD_URL).map(call => call.body.content);

const play = (versions = {}) => {
  const { published = null, rejected = null } = { published: VERSION, ...versions };
  return baseEnv.DB.prepare(
    `INSERT OR REPLACE INTO play_versions (product, part, alpha_published, alpha_rejected, checked_at)
     VALUES ('deaftly', 'app', ?, ?, ?)`,
  )
    .bind(published, rejected, LIVE.toISOString())
    .run();
};

const addTester = (/** @type {string} */ id, fields = {}) => {
  const { contact, invitedAt, leftAt } = {
    contact: null,
    invitedAt: new Date(LIVE.getTime() - HOUR).toISOString(),
    leftAt: null,
    ...fields,
  };
  const email = `${id}@example.com`;
  return baseEnv.DB.prepare(
    `INSERT INTO testers (id, product, google_email, contact_email, inbox, created_at, confirmed_at, added_at, invited_at, left_at)
     VALUES (?1, 'deaftly', ?2, ?3, ?2, ?6, ?6, ?4, ?4, ?5)`,
  )
    .bind(id, email, contact, invitedAt, leftAt, LIVE.toISOString())
    .run();
};

const addRun = (/** @type {number} */ runId, state = "approved") =>
  baseEnv.DB.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, ref, run_id, alpha_tag, callback_url, installation_id, state, created_at)
     VALUES (?, 'oneloneraven/deaftly', 'deaftly', 'release', 'abc', ?, ?, ?, 'https://api.github.com/x', 1, ?, ?)`,
  )
    .bind(`run-${runId}`, VERSION, runId, VERSION, state, LIVE.toISOString())
    .run();

beforeAll(async () => {
  const keys = /** @type {CryptoKeyPair} */ (
    await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )
  );
  const der = new Uint8Array(/** @type {ArrayBuffer} */ (await crypto.subtle.exportKey("pkcs8", keys.privateKey)));
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
});

beforeEach(async () => {
  sent = [];
  calls = [];
  clearInstallationTokens();
  for (const table of ["testers", "play_versions", "alpha_notices", "releases", "audit_events"])
    await baseEnv.DB.exec(`DELETE FROM ${table}`);
  answers = {
    "/repos/oneloneraven/deaftly/installation": () => Response.json({ id: 1 }),
    "/app/installations/1/access_tokens": () =>
      Response.json({ token: "ghs_promote", expires_at: new Date(Date.now() + HOUR).toISOString() }),
    [RUN]: () => Response.json({ artifacts: [{ id: 9, expired: false }] }),
    "/repos/oneloneraven/deaftly/actions/artifacts/9/zip": () =>
      new Response(null, { status: 302, headers: { Location: STORAGE } }),
    [STORAGE]: () => new Response(bytes(REAL_ARCHIVE)),
    [DISCORD_URL]: () => new Response(null, { status: 204 }),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      auth: new Headers(init?.headers).get("Authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return (answers[url.replace("https://api.github.com", "")] ?? (() => new Response("{}", { status: 404 })))();
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await play();
  await addRun(7);
});
afterEach(() => vi.restoreAllMocks());

test("once a version is live each tester gets their own email, once", async () => {
  await addTester("ada");
  await addTester("bo", { contact: "bo@example.org" });
  await tell();
  await tell({}, later(1));
  expect(sent.map(message => [message.to, message.subject])).toEqual([
    ["ada@example.com", "Deaftly 1.33.13 is ready to test"],
    ["bo@example.org", "Deaftly 1.33.13 is ready to test"],
  ]);
  expect(sent[0].text).toContain("- If your phone runs out of memory while Deaftly reads text or listens,");
  expect(sent[0].text).toContain("(https://play.google.com/store/apps/details?id=com.oneloneraven.deaftly)");
  const links = sent.map(message => /alpha\/leave\/#[^)]+/.exec(message.text)?.[0]);
  expect(new Set(links).size).toBe(2);
  expect(pings()).toEqual([]);
});

test("GitHub's token never goes to the storage that holds the list", async () => {
  await addTester("ada");
  await tell();
  expect(calls.find(call => call.url === STORAGE)?.auth).toBeNull();
  expect(calls.find(call => call.url.endsWith("/zip"))?.auth).toBe("Bearer ghs_promote");
});

test("only testers invited before it went live are told", async () => {
  await addTester("ada");
  await addTester("late", { invitedAt: later(1).toISOString() });
  await addTester("waiting", { invitedAt: null });
  await addTester("gone", { leftAt: LIVE.toISOString() });
  await tell();
  await tell({}, later(2));
  expect(sent.map(message => message.to)).toEqual(["ada@example.com"]);
});

test("nothing is sent while Google is still reviewing it", async () => {
  await play({ published: null });
  await addTester("ada");
  await tell();
  expect(sent).toEqual([]);
});

test("a version with nothing testers would notice sends nothing", async () => {
  answers[STORAGE] = () => new Response(archiveOf({ tag: VERSION, code: 1033013, changes: [] }));
  await addTester("ada");
  await tell();
  expect(sent).toEqual([]);
  answers[STORAGE] = () => new Response(bytes(REAL_ARCHIVE));
  await tell({}, later(1));
  expect(sent).toEqual([]);
  expect(pings()).toEqual([]);
});

test("one that fails is tried again without emailing anyone twice", async () => {
  await addTester("ada");
  await addTester("bo");
  const EMAIL = {
    send: async (/** @type {any} */ message) => {
      if (message.to === "ada@example.com") throw new Error("no");
      sent.push(message);
    },
  };
  await tell({ EMAIL });
  await tell({}, later(1));
  expect(sent.map(message => message.to)).toEqual(["bo@example.com", "ada@example.com"]);
  expect(pings()).toEqual([]);
});

test("after a day of failing, the owner is told once and it stops", async () => {
  await addTester("ada");
  const EMAIL = { send: () => Promise.reject(new Error("no")) };
  await tell({ EMAIL });
  expect(pings()).toEqual([]);
  for (const hours of [25, 26]) await tell({ EMAIL }, later(hours));
  expect(pings()).toEqual([
    "**New version email not sent to every tester** · Deaftly v1.33.13\nhttps://engage.oneloneraven.com/deaftly/testers",
  ]);
  await tell({}, later(27));
  expect(sent).toEqual([]);
});

test("a run that kept no list is passed over for the one that did", async () => {
  await addRun(8);
  answers[RUN.replace("/7/", "/8/")] = () => Response.json({ artifacts: [] });
  await addTester("ada");
  await tell();
  expect(sent).toHaveLength(1);
});

test.each([
  ["a list for another version", () => new Response(archiveOf({ tag: "v1.33.12", changes: ["Old"] }))],
  ["a list that isn't one", () => new Response(archiveOf("nope"))],
  ["something that isn't an archive", () => new Response("nope")],
  ["storage that refuses", () => new Response("", { status: 403 })],
])("%s sends nothing", async (_, answer) => {
  answers[STORAGE] = answer;
  await addTester("ada");
  await tell();
  expect(sent).toEqual([]);
});

test("a list from a run nobody approved is never used", async () => {
  await baseEnv.DB.exec("UPDATE releases SET state = 'pending'");
  await addTester("ada");
  await tell();
  expect(sent).toEqual([]);
  expect(calls).toEqual([]);
});

test("the owner is told once when Google rejects a version, and testers aren't", async () => {
  await play({ published: null, rejected: VERSION });
  await addTester("ada");
  for (const hours of [0, 1]) await tell({}, later(hours));
  expect(pings()).toEqual([
    "**Google rejected the Alpha** · Deaftly v1.33.13\nhttps://engage.oneloneraven.com/deaftly",
  ]);
  expect(sent).toEqual([]);
  await play();
  await tell({}, later(2));
  expect(sent).toHaveLength(1);
});

test("the audit log says how many were told, never who", async () => {
  await addTester("ada");
  await tell();
  const { results } = await baseEnv.DB.prepare("SELECT * FROM audit_events").all();
  expect(results).toMatchObject([{ action: "testers.told", target_id: "deaftly" }]);
  expect(JSON.parse(String(results[0].detail))).toEqual({ version: VERSION, sent: 1 });
});

test("a change is escaped in the HTML", () => {
  const { html, text } = newVersionEmail({
    version: "v1.2.3",
    changes: ["Faster <b>reading</b>"],
    updateUrl: "https://x.test/",
    leaveUrl: "https://x.test/leave",
  });
  expect(html).toContain("Faster &lt;b&gt;reading&lt;/b&gt;");
  expect(text).toContain("- Faster <b>reading</b>");
});

test("a file that unpacks to more than the limit is refused", async () => {
  const archive = bytes(REAL_ARCHIVE).buffer;
  await expect(readZipText(archive, "alpha.json", 100)).rejects.toThrow("zip-unreadable");
  await expect(readZipText(archive, "other.json", 1000)).rejects.toThrow("zip-unreadable");
});
