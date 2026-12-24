import { expect, test } from "vitest";
import { lineFor, readEvents } from "../../scripts/watch-events.mjs";

const TOKEN = { client_id: "id.access", client_secret: "secret" };
const event = (/** @type {number} */ id, fields = {}) => ({
  id,
  at: "2026-12-24T21:00:00.000Z",
  type: "release.waiting",
  product: "deaftly",
  part: "oneloneraven/deaftly",
  version: "v1.2.3",
  detail: "release",
  link: "https://engage.oneloneraven.com/releases/x",
  ...fields,
});

/** @param {(Response | Error)[]} answers */
function stub(answers) {
  /** @type {{ url: string, init: any }[]} */
  const calls = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init) => {
    calls.push({ url: String(url), init });
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error("no more answers");
    return answer;
  };
  return { calls, fetchImpl: /** @type {typeof fetch} */ (fetchImpl) };
}

test("a line has the event's parts, leaving out what it lacks", () => {
  expect(lineFor(event(1))).toBe(
    "2026-12-24T21:00:00.000Z  release.waiting  deaftly/oneloneraven/deaftly  v1.2.3  release  https://engage.oneloneraven.com/releases/x",
  );
  expect(lineFor(event(1, { part: null, version: null, detail: null, link: "" }))).toBe(
    "2026-12-24T21:00:00.000Z  release.waiting  deaftly",
  );
});

test("an event can't add lines or control characters", () => {
  expect(lineFor(event(1, { detail: "a\nb\u001b[31m" }))).toContain("  a?b??31m  ");
});

test("it starts from now, then reads page after page until there's nothing new", async () => {
  const start = stub([Response.json({ events: [], next: 5 })]);
  expect(await readEvents(TOKEN, null, start.fetchImpl)).toEqual({ events: [], next: 5 });
  expect(start.calls[0].url).toBe("https://engage.oneloneraven.com/v1/events");
  expect(start.calls[0].init).toMatchObject({
    headers: { "CF-Access-Client-Id": "id.access", "CF-Access-Client-Secret": "secret" },
    redirect: "manual",
  });
  const more = stub([
    Response.json({ events: [event(6)], next: 6 }),
    Response.json({ events: [event(7)], next: 7 }),
    Response.json({ events: [], next: 7 }),
  ]);
  const { events, next } = await readEvents(TOKEN, 5, more.fetchImpl);
  expect([events.map(({ id }) => id), next]).toEqual([[6, 7], 7]);
});

test("a fault part way keeps what was read and its place", async () => {
  for (const fault of [new Error("offline"), new Response("", { status: 502 })]) {
    const { fetchImpl } = stub([Response.json({ events: [event(6)], next: 6 }), fault]);
    expect(await readEvents(TOKEN, 5, fetchImpl)).toEqual({ events: [event(6)], next: 6 });
  }
});

test("a refused token stops it, and Access's redirect to sign in isn't followed", async () => {
  for (const status of [302, 403, 503])
    await expect(readEvents(TOKEN, 5, stub([new Response(null, { status })]).fetchImpl)).rejects.toThrow(
      `Engage refused the token: ${status}`,
    );
});
