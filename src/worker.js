import { adminRouteTemplate, routeAdmin } from "./admin/router.js";
import { refreshGuardian } from "./guardian/snapshot.js";
import { refreshOutcomes } from "./releases/outcome.js";
import { reconcileReleases } from "./releases/reconcile.js";
import { handleGithubWebhook } from "./github/webhook.js";
import { removeOldEvents, routeEvents } from "./api/events.js";
import { routeApprovedRelease } from "./api/releases-approved.js";
import { adminIdentity, appIdentity } from "./lib/access.js";
import { sendToPhones } from "./notifications/devices.js";
import { removeOldNotifications } from "./notifications/notify.js";
import { handleConnect } from "./notifications/phones.js";
import { handleAccountDelete } from "./intake/accounts.js";
import { handleInboundEmail } from "./email/inbound.js";
import { handleSubmission } from "./intake/submissions.js";
import { publicFeed } from "./testimonials/testimonials.js";
import { forbidden, json, notFound } from "./lib/http.js";
import { log, withErrorBoundary } from "./lib/log.js";
import { runRetention } from "./retention.js";
import { refreshHealth } from "./signals/health.js";
import { refreshPlay } from "./signals/play.js";
import { refreshToday, snapshotMetrics } from "./signals/metrics.js";
import { refreshPlanUsage } from "./signals/plan-usage.js";
import { snapshotRequests } from "./signals/requests.js";
import { refreshVersions } from "./signals/versions.js";
import { handleConfirm, handleLeave, handleSignUp } from "./testers/public.js";
import { tellTesters } from "./testers/new-version.js";
import { removeUnconfirmed } from "./testers/store.js";

/**
 * @typedef {{
 *   ASSETS: { fetch: (request: Request) => Promise<Response> },
 *   DB: import("./lib/db.js").Database,
 *   APP_ENV: string,
 *   RELEASE_VERSION?: string,
 *   ADMIN_HOST?: string,
 *   APP_HOST?: string,
 *   PUBLIC_HOST?: string,
 *   ADMIN_ACCESS_CHECK?: string,
 *   ACCESS_TEAM_DOMAIN?: string,
 *   ACCESS_AUD?: string,
 *   ACCESS_APP_AUD?: string,
 *   OWNER_EMAIL?: string,
 *   ATTACHMENTS: {
 *     put: (key: string, value: ArrayBuffer | Uint8Array, options: { httpMetadata: { contentType: string } }) => Promise<unknown>,
 *     get: (key: string) => Promise<{ body: ReadableStream } | null>,
 *     delete: (keys: string | string[]) => Promise<unknown>,
 *   },
 *   EMAIL: import("./email/outbound.js").OutboundEnv["EMAIL"],
 *   GITHUB_APP_CLIENT_ID?: string,
 *   GITHUB_APP_PRIVATE_KEY?: string,
 *   PROMOTE_APP_CLIENT_ID?: string,
 *   PROMOTE_APP_PRIVATE_KEY?: string,
 *   GOOGLE_PLAY_READ_KEY?: string,
 *   WEB_PUSH_KEY?: string,
 *   REPLY_ADDRESS_SECRET?: string,
 *   TURNSTILE_SECRET_KEY?: string,
 *   TURNSTILE_SITEKEY?: string,
 *   INTAKE_WEB_LIMITER?: import("./lib/rate-limit.js").RateLimiter,
 *   INTAKE_APP_LIMITER?: import("./lib/rate-limit.js").RateLimiter,
 *   ACCOUNT_LIMITER?: import("./lib/rate-limit.js").RateLimiter,
 *   DEVICE_LIMITER?: import("./lib/rate-limit.js").RateLimiter,
 *   PHONES?: import("./notifications/phones.js").PhonesEnv["PHONES"],
 *   CLOUDFLARE_ACCOUNT_ID?: string,
 *   BETTER_STACK_TOKEN?: string,
 *   CLOUDFLARE_ANALYTICS_TOKEN?: string,
 *   CL_USAGE_CLIENT_ID?: string,
 *   CL_USAGE_CLIENT_SECRET?: string,
 *   ACCESS_RELEASES_AUD?: string,
 *   RELEASES_CLIENT_ID?: string,
 *   ACCESS_EVENTS_AUD?: string,
 *   EVENTS_CLIENT_ID?: string,
 *   CORAXIA_URL?: string,
 *   GUARDIAN_ADMIN_URL?: string,
 *   HEALTH_DASHBOARD_ID?: string,
 *   HEALTH_ERRORS_QUERY_ID?: string,
 *   HEALTH_LATENCY_QUERY_ID?: string,
 *   HEALTH_COUNTRIES_QUERY_ID?: string,
 *   CORAXIA_CLIENT_ID?: string,
 *   CORAXIA_CLIENT_SECRET?: string,
 *   GUARDIAN_RESULTS_URL?: string,
 *   GUARDIAN_CLIENT_ID?: string,
 *   GUARDIAN_CLIENT_SECRET?: string,
 *   REQUESTS?: import("./lib/metrics.js").AnalyticsEngineDataset,
 * }} Env
 */

/** @typedef {{ waitUntil: (promise: Promise<unknown>) => void }} Context */

const SERVICE_PATHS = ["/v1/releases/approved", "/v1/events"];

/** @type {Record<string, ((env: Env, now: Date) => Promise<unknown>)[]>} */
const CRON_JOBS = {
  "17 3 * * *": [
    runRetention,
    removeUnconfirmed,
    removeOldEvents,
    removeOldNotifications,
    snapshotMetrics,
    snapshotRequests,
  ],
  "7 * * * *": [refreshToday, refreshPlanUsage],
  "*/5 * * * *": [
    refreshHealth,
    refreshVersions,
    tellTesters,
    refreshGuardian,
    reconcileReleases,
    refreshOutcomes,
    sendToPhones,
  ],
  "*/15 * * * *": [refreshPlay],
};

/** @type {Record<string, (request: Request, env: Env, ctx: Context) => Promise<Response>>} */
const TESTER_FORMS = {
  "/v1/testers": handleSignUp,
  "/v1/testers/confirm": handleConfirm,
  "/v1/testers/leave": handleLeave,
};

const PHONES_PATH = "/v1/devices/connect";
const FEED_PATH = /^\/v1\/testimonials\/([^/]+)$/;
const ACCOUNT_PATH = /^\/v1\/accounts\/([^/]+)\/([^/]+)$/;

/** @param {string[]} segments */
function decodeSegments(...segments) {
  try {
    return segments.map(decodeURIComponent);
  } catch {
    return null;
  }
}

/**
 * @param {Request} request
 * @param {Env} env
 * @param {Context} ctx
 */
async function routePublic(request, env, ctx) {
  const { pathname } = new URL(request.url);
  if (pathname === "/v1/github/webhook") return handleGithubWebhook(request, env);
  if (pathname === PHONES_PATH && request.method === "GET") return handleConnect(request, env);
  if (pathname === "/v1/submissions" && ["POST", "OPTIONS"].includes(request.method)) {
    return handleSubmission(request, env, ctx);
  }
  if (Object.hasOwn(TESTER_FORMS, pathname) && request.method === "POST") {
    return TESTER_FORMS[pathname](request, env, ctx);
  }
  const feed = FEED_PATH.exec(pathname);
  if (feed && request.method === "GET") {
    const segments = decodeSegments(feed[1]);
    if (segments) return publicFeed(env, segments[0]);
  }
  const account = ACCOUNT_PATH.exec(pathname);
  if (account && request.method === "DELETE") {
    const segments = decodeSegments(account[1], account[2]);
    if (segments) return handleAccountDelete(request, env, segments[0], segments[1]);
  }
  return notFound();
}

/**
 * @param {URL} url
 * @param {Env} env
 */
function routeOf({ hostname, pathname }, env) {
  if (pathname === "/api/health") return "/api/health";
  if (env.ADMIN_HOST && hostname === env.ADMIN_HOST) {
    return SERVICE_PATHS.includes(pathname) ? pathname : adminRouteTemplate(pathname);
  }
  if (env.APP_HOST && hostname === env.APP_HOST) return adminRouteTemplate(pathname);
  if (env.PUBLIC_HOST && hostname === env.PUBLIC_HOST) {
    if (["/v1/github/webhook", "/v1/submissions", PHONES_PATH].includes(pathname)) return pathname;
    if (Object.hasOwn(TESTER_FORMS, pathname)) return pathname;
    if (FEED_PATH.test(pathname)) return "/v1/testimonials/:product";
    if (ACCOUNT_PATH.test(pathname)) return "/v1/accounts/:product/:account";
  }
  return "other";
}

/**
 * @param {Request} request
 * @param {Env} env
 * @param {Context} ctx
 * @returns {Promise<Response>}
 */
async function handle(request, env, ctx) {
  const { hostname, pathname } = new URL(request.url);
  if (pathname === "/api/health") {
    return json({ ok: true, environment: env.APP_ENV, version: env.RELEASE_VERSION ?? "unreleased" });
  }
  if (env.ADMIN_HOST && hostname === env.ADMIN_HOST) {
    if (pathname === "/v1/releases/approved") return routeApprovedRelease(request, env);
    if (pathname === "/v1/events") return routeEvents(request, env);
    const identity = await adminIdentity(request, env);
    return identity ? routeAdmin(request, env, ctx, identity) : forbidden();
  }
  if (env.APP_HOST && hostname === env.APP_HOST) {
    const identity = await appIdentity(request, env);
    return identity ? routeAdmin(request, env, ctx, identity) : forbidden();
  }
  if (env.PUBLIC_HOST && hostname === env.PUBLIC_HOST) return routePublic(request, env, ctx);
  return notFound();
}

export { PhoneConnections } from "./notifications/phones.js";

export default {
  fetch: withErrorBoundary(handle, routeOf),
  /**
   * @param {import("./email/inbound.js").InboundMessage} message
   * @param {Env} env
   * @param {Context} ctx
   * @returns {Promise<void>}
   */
  email: (message, env, ctx) => handleInboundEmail(message, env, ctx),
  /**
   * @param {{ scheduledTime: number, cron: string }} controller
   * @param {Env} env
   * @param {Context} ctx
   * @returns {Promise<void>}
   */
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime);
    const jobs = CRON_JOBS[controller.cron];
    if (!jobs) log(env, "warn", "cron.unknown");
    for (const job of jobs ?? []) ctx.waitUntil(job(env, now));
  },
};
