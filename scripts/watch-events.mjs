// Prints each new event from Engage as it arrives, one per line, starting after the last one it printed.
// The token file holds {"client_id": "...", "client_secret": "..."} and only its owner may read it.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const FEED = "https://engage.oneloneraven.com/v1/events";
const EVERY_MS = 30_000;
const TIMEOUT_MS = 10_000;
const PLAIN = /[^A-Za-z0-9 ._+/:-]/g;

const TOKEN_FILE = join(homedir(), ".config/engage-events/token.json");
const CURSOR_FILE = join(homedir(), ".local/state/engage-events/cursor");

/** @typedef {{ id: number, at: string, type: string, product: string, part: string | null, version: string | null, detail: string | null, link: string }} FeedEvent */

/** @param {FeedEvent} event */
export const lineFor = ({ at, type, product, part, version, detail, link }) =>
  [at, type, part ? `${product}/${part}` : product, version, detail, link]
    .filter(Boolean)
    .map(value => String(value).replace(PLAIN, "?").slice(0, 200))
    .join("  ");

/**
 * Reads everything new. A network fault or a server error gives nothing, so the next read tries again; a refusal throws,
 * because it won't fix itself.
 * @param {{ client_id: string, client_secret: string }} token
 * @param {number | null} cursor null to start from now
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ events: FeedEvent[], next: number | null }>}
 */
export async function readEvents(token, cursor, fetchImpl = fetch) {
  /** @type {FeedEvent[]} */
  const events = [];
  let next = cursor;
  for (;;) {
    /** @type {Response} */
    let response;
    /** @type {{ events: FeedEvent[], next: number }} */
    let page;
    try {
      response = await fetchImpl(next === null ? FEED : `${FEED}?after=${next}`, {
        headers: { "CF-Access-Client-Id": token.client_id, "CF-Access-Client-Secret": token.client_secret },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status >= 500 && response.status !== 503) return { events, next };
      page = response.ok ? await response.json() : { events: [], next: 0 };
    } catch {
      return { events, next };
    }
    if (!response.ok) throw new Error(`Engage refused the token: ${response.status}`);
    events.push(...page.events);
    const starting = next === null;
    next = page.next;
    if (starting || !page.events.length) return { events, next };
  }
}

/** @param {string} file */
function readToken(file) {
  if (statSync(file).mode & 0o077) throw new Error(`Other users can read ${file}: run chmod 600 on it`);
  const { client_id, client_secret } = JSON.parse(readFileSync(file, "utf8"));
  if (!client_id || !client_secret) throw new Error(`${file} needs a client_id and a client_secret`);
  return { client_id, client_secret };
}

/** @param {string} file */
function readCursor(file) {
  try {
    const value = readFileSync(file, "utf8").trim();
    return /^\d+$/.test(value) ? Number(value) : null;
  } catch {
    return null;
  }
}

async function main() {
  const token = readToken(TOKEN_FILE);
  mkdirSync(dirname(CURSOR_FILE), { recursive: true });
  let cursor = readCursor(CURSOR_FILE);
  for (;;) {
    const { events, next } = await readEvents(token, cursor);
    for (const event of events) console.log(lineFor(event));
    if (next !== null && next !== cursor) writeFileSync(CURSOR_FILE, String(next));
    cursor = next;
    await sleep(EVERY_MS);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
