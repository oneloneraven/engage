import { serviceIdentity } from "../lib/access.js";
import { forbidden, json } from "../lib/http.js";

const CURSOR = /^(0|[1-9][0-9]{0,14})$/;
const PAGE = 100;
const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   ADMIN_HOST?: string,
 *   ACCESS_TEAM_DOMAIN?: string,
 *   ACCESS_EVENTS_AUD?: string,
 *   EVENTS_CLIENT_ID?: string,
 * }} EventsEnv
 */

/**
 * What has changed since an event, oldest first, for the watcher's Access service token only. Without `after` it says
 * where the feed is now, so a new reader starts from here.
 * @param {Request} request
 * @param {EventsEnv} env
 * @param {{ fetchImpl?: typeof fetch, nowS?: number }} [options]
 * @returns {Promise<Response>}
 */
export async function routeEvents(request, env, options) {
  const target = { aud: env.ACCESS_EVENTS_AUD, clientId: env.EVENTS_CLIENT_ID };
  if (!env.ACCESS_TEAM_DOMAIN || !target.aud || !target.clientId) return json({ error: "not-configured" }, 503);
  if (!(await serviceIdentity(request, env, target, options))) return forbidden();
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Cache-Control": "no-store" } });
  const after = new URL(request.url).searchParams.get("after");
  if (after === null) {
    const newest = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM events").first();
    return json({ events: [], next: Number(newest?.id) });
  }
  if (!CURSOR.test(after)) return json({ error: "bad-request" }, 400);
  const { results } = await env.DB.prepare(
    `SELECT events.*, COALESCE(products.route, products.slug) AS route FROM events
     LEFT JOIN products ON products.slug = events.product
     WHERE events.id > ? ORDER BY events.id LIMIT ?`,
  )
    .bind(Number(after), PAGE)
    .all();
  return json({
    events: results.map(({ id, at, type, product, part, version, detail, release_id: releaseId, route }) => ({
      id,
      at,
      type,
      product,
      part,
      version,
      detail,
      link: `https://${env.ADMIN_HOST}/${releaseId ? `releases/${releaseId}` : (route ?? "")}`,
    })),
    next: Number(results.at(-1)?.id ?? after),
  });
}

/**
 * Deletes events older than 30 days.
 * @param {EventsEnv} env
 * @param {Date} now
 * @returns {Promise<void>}
 */
export async function removeOldEvents(env, now) {
  await env.DB.prepare("DELETE FROM events WHERE at < ?")
    .bind(new Date(now.getTime() - KEEP_DAYS * DAY_MS).toISOString())
    .run();
}
