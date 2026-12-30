import { DurableObject } from "cloudflare:workers";
import { json } from "../lib/http.js";
import { base64url } from "../lib/jwt.js";
import { log } from "../lib/log.js";
import { clientIp, isLimited } from "../lib/rate-limit.js";

const MOST_AT_ONCE = 20;
const RETRY_MS = 30_000;
const KEY_BYTES = 32;
const REPLACED = 4000;
const REMOVED = 4001;

/**
 * @typedef {{ send: () => Promise<void>, drop: (id: string) => Promise<void>, sendTo: (id: string, message: Message) => Promise<boolean>, seen: () => Promise<Record<string, string>>, fetch: (request: Request) => Promise<Response> }} Connections
 * @typedef {import("./devices.js").Message} Message
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   APP_ENV?: string,
 *   RELEASE_VERSION?: string,
 *   PHONES?: { getByName: (name: string) => Connections },
 *   DEVICE_LIMITER?: import("../lib/rate-limit.js").RateLimiter,
 * }} PhonesEnv
 */

/** @param {PhonesEnv} env */
export function connections(env) {
  if (!env.PHONES) throw new Error("phones-not-configured");
  return env.PHONES.getByName("phones");
}

/** @param {string} key */
export async function hashOf(key) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/** A phone's key: 256 random bits, as 43 characters. */
export const newKey = () => base64url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));

/**
 * A phone opening its connection, with its key in a header and the last notification it showed in `after`.
 * @param {Request} request
 * @param {PhonesEnv} env
 * @returns {Promise<Response>}
 */
export async function handleConnect(request, env) {
  if (await isLimited(env.DEVICE_LIMITER, `device:${clientIp(request)}`)) return json({ error: "rate-limited" }, 429);
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "bad-request" }, 426);
  const after = new URL(request.url).searchParams.get("after") ?? "";
  if (!/^\d{1,15}$/.test(after)) return json({ error: "bad-request" }, 400);
  const key = /^Bearer ([\w-]{43})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  const row =
    key &&
    (await env.DB.prepare("UPDATE devices SET reached_at = ? WHERE key_hash = ? RETURNING id")
      .bind(new Date().toISOString(), await hashOf(key))
      .first());
  if (!row) return json({ error: "unauthorised" }, 401);
  const headers = { Upgrade: "websocket", "Phone-Id": String(row.id), "Phone-After": after };
  return connections(env).fetch(new Request("https://phones/", { headers }));
}

/**
 * Holds every phone's connection, and sleeps while they're idle. What each phone still has to be sent comes from the
 * database and not from the caller, so one that was missed goes with the next, in order and once.
 */
export class PhoneConnections extends DurableObject {
  #last = Promise.resolve();

  /** @param {any} ctx @param {PhonesEnv} env */
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** @param {Request} request from handleConnect, which has checked the phone's key */
  async fetch(request) {
    const id = String(request.headers.get("Phone-Id"));
    const { 0: client, 1: server } = new WebSocketPair();
    for (const old of this.#open(id)) old.close(REPLACED, "replaced");
    this.ctx.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id, after: Number(request.headers.get("Phone-After")) });
    this.ctx.waitUntil(this.send());
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Sends every phone what it hasn't had. One at a time, so nothing is sent twice. */
  send() {
    this.#last = this.#last
      .then(() => this.#sendWaiting())
      .catch(async error => {
        log(this.env, "warn", "phones.failed", { errorName: error instanceof Error ? error.name : "unknown" });
        await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
      });
    return this.#last;
  }

  alarm() {
    return this.send();
  }

  /** @param {string} id @param {Message} message @returns {boolean} whether the phone is connected */
  sendTo(id, message) {
    const sockets = this.#open(id);
    for (const socket of sockets) socket.send(JSON.stringify(message));
    return sockets.length > 0;
  }

  /** @param {string} id a phone that's been removed */
  drop(id) {
    for (const socket of this.#open(id)) socket.close(REMOVED, "removed");
  }

  /** When each connected phone last checked its connection. */
  seen() {
    /** @type {Record<string, string>} */
    const seen = {};
    for (const socket of this.#open()) {
      const at = this.ctx.getWebSocketAutoResponseTimestamp(socket);
      if (at) seen[socket.deserializeAttachment().id] = at.toISOString();
    }
    return seen;
  }

  /** Nothing a phone sends is used. Its "ping" is answered without waking this. */
  webSocketMessage() {}

  /** @param {any} socket */
  async webSocketClose(socket) {
    const at = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.toISOString();
    if (!at) return;
    await this.env.DB.prepare("UPDATE devices SET reached_at = ? WHERE id = ? AND reached_at < ?")
      .bind(at, socket.deserializeAttachment().id, at)
      .run();
  }

  /** @param {string} [id] @returns {any[]} */
  #open(id) {
    return this.ctx.getWebSockets(id).filter((/** @type {any} */ { readyState }) => readyState === WebSocket.OPEN);
  }

  async #sendWaiting() {
    const sockets = this.#open();
    if (sockets.length === 0) return;
    const { results } = await this.env.DB.prepare("SELECT id FROM devices WHERE type = 'phone'").all();
    const phones = new Set(results.map((/** @type {{ id: string }} */ row) => row.id));
    for (const socket of sockets) {
      const { id, after } = socket.deserializeAttachment();
      if (!phones.has(id)) {
        socket.close(REMOVED, "removed");
        continue;
      }
      for (const message of await this.#after(after)) {
        if (socket.readyState !== WebSocket.OPEN) break;
        socket.send(JSON.stringify(message));
        socket.serializeAttachment({ id, after: message.id });
      }
    }
  }

  /** @param {number} after @returns {Promise<any[]>} the notifications since that one, or how many when there are too many */
  async #after(after) {
    const { results } = await this.env.DB.prepare(
      "SELECT id, at, title, body, path FROM notifications WHERE id > ? ORDER BY id LIMIT ?",
    )
      .bind(after, MOST_AT_ONCE + 1)
      .all();
    if (results.length <= MOST_AT_ONCE) return results;
    const { missed, id } = await this.env.DB.prepare(
      "SELECT COUNT(*) AS missed, MAX(id) AS id FROM notifications WHERE id > ?",
    )
      .bind(after)
      .first();
    return [{ id, missed }];
  }
}
