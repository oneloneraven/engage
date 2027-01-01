import app from "../../android/version.json" with { type: "json" };
import { readGuardian } from "../guardian/read.js";
import * as v from "valibot";
import { recordAudit } from "../audit.js";
import { replyAddressFrom, sendReply } from "../email/outbound.js";
import { createIssue } from "../github/app.js";
import { issueDraft } from "../github/issue-draft.js";
import { json, notFound } from "../lib/http.js";
import { log } from "../lib/log.js";
import { codePointLength } from "../lib/text.js";
import { addBrowser, addPhone, listDevices, pushKey, removeDevice, testDevice } from "../notifications/devices.js";
import { changeSetting, KINDS, readSettings } from "../notifications/settings.js";
import { getProduct } from "../registry.js";
import { approvalLink, CoraxiaUnavailable } from "../releases/coraxia.js";
import { startPromote } from "../releases/promote.js";
import { releaseContext, reviewRelease } from "../releases/review.js";
import { releaseProgress } from "../releases/outcome.js";
import { dismissRelease, getRelease, listActiveReleases, listReleases } from "../releases/store.js";
import { productReader } from "../products/pages.js";
import { readBreakdown } from "../signals/breakdown.js";
import { readProduct } from "../signals/read.js";
import { inviteTesters, sendTestEmails } from "../testers/send.js";
import { listTesters, markTakenOff, removeAllTesters } from "../testers/store.js";
import { approve, createExcerpt, deleteItemWithTestimonials, withdraw } from "../testimonials/testimonials.js";
import { counts, getItem, listItems, setFlags } from "./items.js";

/** @typedef {import("../worker.js").Env} Env */
/** @typedef {import("../worker.js").Context} Context */
/** @typedef {{ email: string }} Identity */

/**
 * @typedef {{
 *   request: Request,
 *   env: Env,
 *   actor: string,
 *   params: string[],
 *   url: URL,
 * }} RouteContext
 */

const CLIENT_ERRORS = {
  "not-found": 404,
  "release-not-pending": 409,
  "release-not-failed": 409,
  "release-expired": 409,
  "release-not-approved-in-coraxia": 409,
  "release-approval-mismatch": 409,
  "release-attempt-unknown": 409,
  "no-contact": 409,
  "issue-exists": 409,
  "no-consent": 409,
  "not-faithful": 409,
  "repo-not-registered": 400,
  "bad-cursor": 400,
  "bad-request": 400,
  "product-unavailable": 502,
  "reply-secret-missing": 502,
  "github-app-not-configured": 502,
  "promote-app-not-configured": 502,
  "promote-unavailable": 502,
  "promote-failed": 502,
  "nothing-to-promote": 409,
  "not-been-to-alpha": 409,
  "no-release-source": 409,
  "not-promotable": 409,
  "repo-not-gated": 409,
  "send-failed": 502,
  "tester-email-failed": 502,
  "browser-not-supported": 400,
  "device-gone": 410,
  "device-unreachable": 502,
  "phone-not-connected": 409,
  "push-not-configured": 502,
};

const ATTACHMENT_FALLBACK_TYPE = "application/octet-stream";
const MEDIA_TYPE = /^[A-Za-z0-9][\w.+-]*\/[A-Za-z0-9][\w.+-]*$/;
const FILENAME_MAX = 100;

/**
 * @param {number} min
 * @param {number} max
 */
const trimmedText = (min, max) =>
  v.pipe(
    v.string(),
    v.trim(),
    v.check(value => codePointLength(value) >= min),
    v.check(value => codePointLength(value) <= max),
  );

const flagsSchema = v.strictObject({
  read: v.optional(v.boolean()),
  starred: v.optional(v.boolean()),
  archived: v.optional(v.boolean()),
  junk: v.optional(v.boolean()),
  replyOwed: v.optional(v.literal(false)),
});
const settingSchema = v.strictObject({ on: v.boolean() });
const browserSchema = v.strictObject({
  name: trimmedText(1, 60),
  endpoint: v.pipe(v.string(), v.maxLength(1000)),
  p256dh: v.pipe(v.string(), v.maxLength(200)),
  auth: v.pipe(v.string(), v.maxLength(100)),
});
const phoneSchema = v.strictObject({ name: trimmedText(1, 60) });
const replySchema = v.strictObject({ text: trimmedText(1, 10_000) });
const issueSchema = v.strictObject({
  repo: v.pipe(v.string(), v.maxLength(140)),
  title: trimmedText(1, 256),
  body: trimmedText(1, 65_000),
  labels: v.pipe(v.array(v.pipe(v.string(), v.maxLength(50))), v.maxLength(10)),
});
const excerptSchema = v.strictObject({ excerpt: trimmedText(1, 2000) });
const blocklistSchema = v.strictObject({
  pattern: v.pipe(
    v.string(),
    v.maxLength(254),
    v.regex(/^[^\s@]*@[^\s@]+\.[^\s@]+$/),
    v.check(pattern => pattern === pattern.toLowerCase()),
  ),
});
const querySchema = v.object({
  product: v.optional(v.pipe(v.string(), v.maxLength(64))),
  kind: v.optional(v.picklist(["issue", "feedback", "email"])),
  state: v.optional(v.picklist(["new", "open", "archived", "starred", "junk", "reply-owed"])),
  hasIssue: v.optional(v.picklist(["true", "false"])),
  q: v.optional(v.pipe(v.string(), v.maxLength(200))),
  cursor: v.optional(v.pipe(v.string(), v.maxLength(500))),
  limit: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/))),
});

/**
 * @param {Request} request
 * @returns {Promise<unknown>}
 */
async function readJson(request) {
  const type = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new Error("bad-request");
  try {
    return await request.json();
  } catch {
    throw new Error("bad-request");
  }
}

/**
 * @template {v.GenericSchema} S
 * @param {S} schema
 * @param {unknown} input
 * @returns {v.InferOutput<S>}
 */
function parse(schema, input) {
  const result = v.safeParse(schema, input);
  if (!result.success) throw new Error("bad-request");
  return result.output;
}

/**
 * @template {v.GenericSchema} S
 * @param {S} schema
 * @param {Request} request
 */
async function bodyOf(schema, request) {
  return parse(schema, await readJson(request));
}

/** @param {string} id */
async function requireItem(env, id) {
  const item = await getItem(env, id);
  if (!item) throw new Error("not-found");
  return item;
}

/** An item as the admin app shows it, with the address a reply would come from. @param {string} id */
async function shownItem(env, id) {
  const item = await requireItem(env, id);
  const product = await getProduct(env, item.product);
  return json({ ...item, replyFrom: product && replyAddressFrom(item, product) });
}

/** @param {string} filename */
function safeFilename(filename) {
  const cleaned = [...filename.replace(/[^A-Za-z0-9._ -]/g, "_")].slice(0, FILENAME_MAX).join("").replace(/^\.+/, "");
  return cleaned.trim() === "" ? "attachment" : cleaned;
}

/** @param {RouteContext} context */
async function itemsList({ env, url }) {
  const query = parse(querySchema, Object.fromEntries(url.searchParams));
  const { hasIssue, limit, ...rest } = query;
  return json(
    await listItems(env, {
      ...rest,
      ...(hasIssue !== undefined && { hasIssue: hasIssue === "true" }),
      ...(limit !== undefined && { limit: Number(limit) }),
    }),
  );
}

/** @param {RouteContext} context */
async function itemRead({ env, actor, params: [id] }) {
  const item = await requireItem(env, id);
  if (item.readAt === null) await setFlags(env, id, { read: true }, actor);
  return shownItem(env, id);
}

/** @param {RouteContext} context */
async function itemPatch({ env, actor, request, params: [id] }) {
  const change = await bodyOf(flagsSchema, request);
  await setFlags(env, id, change, actor);
  return shownItem(env, id);
}

/** @param {RouteContext} context */
async function itemDelete({ env, actor, params: [id] }) {
  await deleteItemWithTestimonials(env, id, actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function replyCreate({ env, actor, request, params: [id] }) {
  const { text } = await bodyOf(replySchema, request);
  const item = await requireItem(env, id);
  const product = await getProduct(env, item.product);
  if (!product) throw new Error("not-found");
  return json(await sendReply(env, item, product, text, actor), 201);
}

/** @param {RouteContext} context */
async function draftRead({ env, params: [id] }) {
  const item = await requireItem(env, id);
  const product = await getProduct(env, item.product);
  if (!product) throw new Error("not-found");
  return json(issueDraft(item, product));
}

/** @param {RouteContext} context */
async function issueCreate({ env, actor, request, params: [id] }) {
  const draft = await bodyOf(issueSchema, request);
  return json(await createIssue(env, id, draft, actor), 201);
}

/** @param {RouteContext} context */
async function excerptCreate({ env, actor, request, params: [id] }) {
  const { excerpt } = await bodyOf(excerptSchema, request);
  return json(await createExcerpt(env, id, excerpt, actor), 201);
}

/** @param {RouteContext} context */
async function testimonialApprove({ env, actor, params: [id] }) {
  await approve(env, id, actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function testimonialWithdraw({ env, actor, params: [id] }) {
  await withdraw(env, id, actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function blocklistAdd({ env, actor, request }) {
  const { pattern } = await bodyOf(blocklistSchema, request);
  const result = await env.DB.prepare("INSERT OR IGNORE INTO blocklist (pattern, created_at) VALUES (?, ?)")
    .bind(pattern, new Date().toISOString())
    .run();
  if (result.meta.changes > 0) {
    await recordAudit(env, {
      actor,
      action: "blocklist.added",
      targetType: "blocklist",
      targetId: "blocklist",
      detail: {},
    });
  }
  return json({ ok: true });
}

const RELEASE_STATES = ["pending", "approved", "rejected", "expired"];
const decisionSchema = v.strictObject({ note: v.optional(trimmedText(1, 1000)) });

/**
 * A release with the addresses the page links to.
 * @param {Env} env
 * @param {import("../releases/store.js").Release} release
 */
const withLinks = (env, release) => ({
  ...release,
  approveUrl: approvalLink(env, release),
  runUrl: `https://github.com/${release.repo}/actions/runs/${release.runId}`,
});

/** @param {RouteContext} context */
async function releasesList({ env, url }) {
  const state = url.searchParams.get("state") || undefined;
  const product = url.searchParams.get("product") || undefined;
  if (state === "active")
    return json({ releases: (await listActiveReleases(env)).map(release => withLinks(env, release)) });
  if (state && !RELEASE_STATES.includes(state)) throw new Error("bad-request");
  const releases = await listReleases(env, {
    state: /** @type {import("../releases/store.js").ReleaseState | undefined} */ (state),
    product,
  });
  return json({ releases: releases.map(release => withLinks(env, release)) });
}

/** @param {RouteContext} context */
async function repositoriesRead({ env }) {
  return json(await readGuardian(env, new Date()));
}

/** @param {RouteContext} context */
async function productPageRead({ env, params: [route, path] }) {
  const row = await env.DB.prepare("SELECT slug FROM products WHERE route = ?").bind(route).first();
  const reader = row && productReader(String(row.slug), path);
  if (!reader) throw new Error("not-found");
  return json(await reader(env));
}

/** @param {Env} env @param {string} route */
async function productWithTesters(env, route) {
  const row = await env.DB.prepare("SELECT slug FROM products WHERE route = ? AND testers_url IS NOT NULL")
    .bind(route)
    .first();
  const product = row && (await getProduct(env, String(row.slug)));
  if (!product) throw new Error("not-found");
  return product;
}

/** @param {RouteContext} context */
async function testersRead({ env, params: [route] }) {
  return json(await listTesters(env, (await productWithTesters(env, route)).slug));
}

/** @param {RouteContext} context */
async function testersDelete({ env, actor, params: [route] }) {
  await removeAllTesters(env, (await productWithTesters(env, route)).slug, actor);
  return json({ ok: true });
}

const testerIdsSchema = v.strictObject({
  ids: v.pipe(v.array(v.pipe(v.string(), v.maxLength(26))), v.minLength(1), v.maxLength(200)),
});

/** @param {RouteContext} context */
async function testersAdded({ env, actor, request, params: [route] }) {
  const { ids } = await bodyOf(testerIdsSchema, request);
  return json(await inviteTesters(env, await productWithTesters(env, route), ids, actor));
}

/** @param {RouteContext} context */
async function testersTakenOff({ env, actor, request, params: [route] }) {
  const { ids } = await bodyOf(testerIdsSchema, request);
  await markTakenOff(env, (await productWithTesters(env, route)).slug, ids, actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function testerEmailsTest({ env, actor, params: [route] }) {
  await sendTestEmails(env, await productWithTesters(env, route), actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function productRead({ env, params: [route] }) {
  const row = await env.DB.prepare("SELECT slug FROM products WHERE route = ?").bind(route).first();
  const detail = row && (await readProduct(env, String(row.slug), new Date()));
  if (!detail) throw new Error("not-found");
  return json({ slug: String(row.slug), ...detail });
}

/** @param {RouteContext} context */
async function breakdownRead({ env, params: [route, metric] }) {
  const row = await env.DB.prepare("SELECT slug FROM products WHERE route = ?").bind(route).first();
  const breakdown = row && (await readBreakdown(env, String(row.slug), metric, new Date()));
  if (!breakdown) throw new Error("not-found");
  return json(breakdown);
}

/** @param {RouteContext} context */
async function releaseRead({ env, params: [id] }) {
  const release = await getRelease(env, id);
  if (!release) throw new Error("not-found");
  return json({
    release: withLinks(env, release),
    approveUrl: approvalLink(env, release),
    ...(await releaseContext(env, release)),
  });
}

/** @param {RouteContext} context */
async function releaseProgressRead({ env, params: [id] }) {
  const { release, step } = await releaseProgress(env, id);
  return json({ release: withLinks(env, release), step });
}

/** @param {RouteContext} context */
async function releaseDismiss({ env, actor, params: [id] }) {
  await dismissRelease(env, id, actor);
  return json({ ok: true });
}

/** @param {"approved" | "rejected"} decision */
const releaseDecide =
  decision =>
  /** @param {RouteContext} context */
  async ({ env, actor, request, params: [id] }) => {
    const { note } = await bodyOf(decisionSchema, request);
    const release = await reviewRelease(env, id, decision, actor, decision === "rejected" ? note : undefined);
    return json({ release: withLinks(env, release) });
  };

const promoteSchema = v.strictObject({ skipAlpha: v.optional(v.boolean()) });

/** @param {import("../releases/promote.js").PromoteTarget} target */
const partPromote =
  target =>
  /** @param {RouteContext} context */
  async ({ request, env, actor, params: [slug, part] }) => {
    const { skipAlpha } = request.headers.has("Content-Type") ? await bodyOf(promoteSchema, request) : {};
    const { release, tag, started } = await startPromote(env, actor, slug, part, target, skipAlpha);
    if (!started)
      return json({ tag, started, release: release && { ...release, approveUrl: approvalLink(env, release) } });
    return json({ tag, started, release: null }, 202);
  };

/** @param {RouteContext} context */
async function countsRead({ env }) {
  return json(await counts(env));
}

/** @param {RouteContext} context */
async function attachmentRead({ env, params: [itemId, attachmentId] }) {
  const row = await env.DB.prepare(
    "SELECT r2_key, filename, content_type FROM attachments WHERE id = ? AND item_id = ?",
  )
    .bind(attachmentId, itemId)
    .first();
  if (!row) return notFound();
  const object = await env.ATTACHMENTS.get(String(row.r2_key));
  if (!object) return notFound();
  const type =
    typeof row.content_type === "string" && MEDIA_TYPE.test(row.content_type)
      ? row.content_type
      : ATTACHMENT_FALLBACK_TYPE;
  return new Response(object.body, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${safeFilename(String(row.filename ?? ""))}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}

const FORMATTED_VIEW_POLICY =
  "sandbox; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

/**
 * Inbound HTML is served as its own sandboxed document, never handed to the admin page's scripts.
 * @param {RouteContext} context
 */
async function messageHtmlRead({ env, params: [itemId, messageId] }) {
  const row = await env.DB.prepare(
    "SELECT body_html FROM messages WHERE id = ? AND item_id = ? AND body_html IS NOT NULL",
  )
    .bind(messageId, itemId)
    .first();
  if (!row) return notFound();
  return new Response(String(row.body_html), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": FORMATTED_VIEW_POLICY,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}

/** The newest Android app and the release it came with, so an older one can offer it. @param {RouteContext} context */
const appRead = async ({ env }) => json({ version: app.version, release: env.RELEASE_VERSION ?? null });

/** @param {RouteContext} context */
async function notificationsRead({ env }) {
  const [settings, devices] = await Promise.all([readSettings(env), listDevices(env)]);
  return json({ settings, devices, pushKey: pushKey(env) });
}

/** @param {RouteContext} context */
async function notificationSettingChange({ env, actor, request, params: [kind] }) {
  const { on } = await bodyOf(settingSchema, request);
  const known = KINDS.find(candidate => candidate === kind);
  if (!known) throw new Error("not-found");
  await changeSetting(env, known, on, actor);
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function deviceAdd({ env, actor, request }) {
  return json({ id: await addBrowser(env, await bodyOf(browserSchema, request), actor) }, 201);
}

/** @param {RouteContext} context */
async function phoneAdd({ env, actor, request }) {
  return json(await addPhone(env, await bodyOf(phoneSchema, request), actor), 201);
}

/** @param {RouteContext} context */
async function deviceRemove({ env, actor, params: [id] }) {
  if (!(await removeDevice(env, id, actor))) throw new Error("not-found");
  return json({ ok: true });
}

/** @param {RouteContext} context */
async function deviceTest({ env, params: [id] }) {
  await testDevice(env, id);
  return json({ ok: true });
}

/** @type {{ pattern: RegExp, handlers: Record<string, (context: RouteContext) => Promise<Response>> }[]} */
const ROUTES = [
  { pattern: /^\/api\/app$/, handlers: { GET: appRead } },
  { pattern: /^\/api\/items$/, handlers: { GET: itemsList } },
  { pattern: /^\/api\/items\/([^/]+)$/, handlers: { GET: itemRead, PATCH: itemPatch, DELETE: itemDelete } },
  { pattern: /^\/api\/items\/([^/]+)\/replies$/, handlers: { POST: replyCreate } },
  { pattern: /^\/api\/items\/([^/]+)\/issue-draft$/, handlers: { GET: draftRead } },
  { pattern: /^\/api\/items\/([^/]+)\/issue$/, handlers: { POST: issueCreate } },
  { pattern: /^\/api\/items\/([^/]+)\/testimonials$/, handlers: { POST: excerptCreate } },
  { pattern: /^\/api\/items\/([^/]+)\/attachments\/([^/]+)$/, handlers: { GET: attachmentRead } },
  { pattern: /^\/api\/items\/([^/]+)\/messages\/([^/]+)\/html$/, handlers: { GET: messageHtmlRead } },
  { pattern: /^\/api\/testimonials\/([^/]+)\/approve$/, handlers: { POST: testimonialApprove } },
  { pattern: /^\/api\/testimonials\/([^/]+)\/withdraw$/, handlers: { POST: testimonialWithdraw } },
  { pattern: /^\/api\/blocklist$/, handlers: { POST: blocklistAdd } },
  { pattern: /^\/api\/counts$/, handlers: { GET: countsRead } },
  { pattern: /^\/api\/repositories$/, handlers: { GET: repositoriesRead } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)$/, handlers: { GET: productRead } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/testers$/, handlers: { GET: testersRead, DELETE: testersDelete } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/testers\/added$/, handlers: { POST: testersAdded } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/testers\/taken-off$/, handlers: { POST: testersTakenOff } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/testers\/test-emails$/, handlers: { POST: testerEmailsTest } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/([a-z0-9-]+)$/, handlers: { GET: productPageRead } },
  { pattern: /^\/api\/products\/([a-z0-9-]+)\/usage\/([a-z0-9-]+)$/, handlers: { GET: breakdownRead } },
  {
    pattern: /^\/api\/products\/([a-z0-9-]+)\/parts\/([a-z0-9-]+)\/promote$/,
    handlers: { POST: partPromote("production") },
  },
  {
    pattern: /^\/api\/products\/([a-z0-9-]+)\/parts\/([a-z0-9-]+)\/promote-alpha$/,
    handlers: { POST: partPromote("alpha") },
  },
  { pattern: /^\/api\/notifications$/, handlers: { GET: notificationsRead } },
  { pattern: /^\/api\/notifications\/settings\/([a-z]+)$/, handlers: { PUT: notificationSettingChange } },
  { pattern: /^\/api\/notifications\/devices$/, handlers: { POST: deviceAdd } },
  { pattern: /^\/api\/notifications\/phones$/, handlers: { POST: phoneAdd } },
  { pattern: /^\/api\/notifications\/devices\/([^/]+)$/, handlers: { DELETE: deviceRemove } },
  { pattern: /^\/api\/notifications\/devices\/([^/]+)\/test$/, handlers: { POST: deviceTest } },
  { pattern: /^\/api\/releases$/, handlers: { GET: releasesList } },
  { pattern: /^\/api\/releases\/([^/]+)$/, handlers: { GET: releaseRead } },
  { pattern: /^\/api\/releases\/([^/]+)\/progress$/, handlers: { GET: releaseProgressRead } },
  { pattern: /^\/api\/releases\/([^/]+)\/dismiss$/, handlers: { POST: releaseDismiss } },
  { pattern: /^\/api\/releases\/([^/]+)\/approve$/, handlers: { POST: releaseDecide("approved") } },
  { pattern: /^\/api\/releases\/([^/]+)\/reject$/, handlers: { POST: releaseDecide("rejected") } },
];

const PAGE_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** @param {Response} asset */
function withPagePolicy(asset) {
  const response = new Response(asset.body, asset);
  response.headers.set("Content-Security-Policy", PAGE_POLICY);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

/**
 * One of Engage's pages or their files. A script or style it doesn't have is missing, not the home page: a page caught
 * by a release going out asks for the other version's.
 * @param {Request} request
 * @param {Env} env
 * @param {string} pathname
 */
async function pageOrFile(request, env, pathname) {
  const asset = await env.ASSETS.fetch(request);
  if (pathname.startsWith("/assets/") && asset.headers.get("Content-Type")?.startsWith("text/html")) return notFound();
  return withPagePolicy(asset);
}

/** @param {unknown} error */
function errorResponse(error, env) {
  if (error instanceof CoraxiaUnavailable) return json({ error: "coraxia-unavailable" }, 502);
  const message = error instanceof Error ? error.message : "";
  const status = Object.hasOwn(CLIENT_ERRORS, message)
    ? CLIENT_ERRORS[/** @type {keyof typeof CLIENT_ERRORS} */ (message)]
    : /^github-\d+$/.test(message) || message === "source-unavailable"
      ? 502
      : null;
  if (status === null) {
    log(env, "error", "admin.unhandled", { errorName: error instanceof Error ? error.name : "Error" });
    return json({ error: "internal" }, 500);
  }
  return json({ error: message }, status);
}

/**
 * The admin route a path matches, as a template such as `/api/items/:param`, so a log never holds an id.
 * @param {string} pathname
 */
export function adminRouteTemplate(pathname) {
  if (!pathname.startsWith("/api/")) return "admin page";
  const route = ROUTES.find(({ pattern }) => pattern.test(pathname));
  if (!route) return "admin other";
  return `admin ${route.pattern.source
    .slice(1, -1)
    .replaceAll(/\([^)]*\)/g, ":param")
    .replaceAll("\\/", "/")}`;
}

/**
 * @param {Request} request
 * @param {Env} env
 * @param {Context} _ctx
 * @param {Identity} identity
 * @returns {Promise<Response>}
 */
export async function routeAdmin(request, env, _ctx, identity) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname.startsWith("/v1/")) return notFound();
  if (!pathname.startsWith("/api/")) return pageOrFile(request, env, pathname);

  for (const { pattern, handlers } of ROUTES) {
    const match = pattern.exec(pathname);
    if (!match) continue;
    const handler = Object.hasOwn(handlers, request.method) ? handlers[request.method] : undefined;
    if (!handler) {
      return json({ error: "method-not-allowed" }, 405, { Allow: Object.keys(handlers).join(", ") });
    }
    let params;
    try {
      params = match.slice(1).map(decodeURIComponent);
    } catch {
      return notFound();
    }
    try {
      return await handler({ request, env, actor: identity.email, params, url });
    } catch (error) {
      return errorResponse(error, env);
    }
  }
  return notFound();
}
