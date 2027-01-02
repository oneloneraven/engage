import { sentenceFor } from "./errors.js";
import { setSignedOut } from "./signed-out.js";

/** @typedef {import("../admin/items.js").ItemSummary} ItemSummary */
/** @typedef {import("../admin/items.js").ItemDetail & { replyFrom: string | null }} ItemDetail */
/** @typedef {import("../github/app.js").IssueDraft} IssueDraft */
/**
 * @typedef {{ status: string, reason: string | null, link: string | null, checkedAt: string | null }} HealthSignal
 * @typedef {import("../signals/read.js").EngagementSignal} EngagementSignal
 * @typedef {import("../signals/read.js").BetaSignal} BetaSignal
 * @typedef {import("../signals/read.js").PartSignal} PartSignal
 * @typedef {{ health: HealthSignal, engagement: EngagementSignal[], beta: BetaSignal | null, parts?: PartSignal[] }} Signals
 * @typedef {{ id: string, ref: string | null, sha: string, environment: string, at: string }} LatestRelease
 * @typedef {{ name: string, colour: string | null, route?: string | null, new: number, open: number, replyOwed: number, icon?: string | null, hasInbox?: boolean, hasUsage?: boolean, hasRepositories?: boolean, unread?: number, oldestReplyOwedAt?: string | null, latestMessageAt?: string | null, releasesWaiting?: number, releasesFailed?: number, latestRelease?: LatestRelease | null, repositoriesFailing?: import("../guardian/read.js").FailingRepository[], signals?: Signals | null }} ProductCounts
 * @typedef {{ new: number, open: number, replyOwed: number, releasesWaiting: number, links?: { guardian?: string, coraxia?: string }, healthFailing?: number, guardianConnected?: boolean, guardianStandard?: string | null, guardianRefreshedAt?: string | null, guardianStale?: boolean, oldestReplyOwedAt?: string | null, repositoriesFailing?: number, repositoriesChecked?: number, noProductRepositoriesFailing?: import("../guardian/read.js").FailingRepository[], byProduct: Record<string, ProductCounts> }} Counts
 */

class ApiError extends Error {
  /**
   * @param {string} code
   * @param {number} status
   */
  constructor(code, status) {
    super(sentenceFor(code));
    this.code = code;
    this.status = status;
  }
}

const ANSWER_LIMIT_MS = 10_000;

/**
 * Reads something a page refreshes, giving up when no answer comes: a request left hanging by a phone that slept or
 * changed network would otherwise hold up every refresh after it.
 * @param {string} path
 * @returns {Promise<any>}
 */
async function readLive(path) {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ANSWER_LIMIT_MS);
  try {
    return await request("GET", path, undefined, limit.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
async function request(method, path, body, signal) {
  /** @type {Response} */
  let response;
  try {
    response = await fetch(path, {
      method,
      signal,
      // Without this, Access answers an expired sign-in with a redirect that reads as a network failure.
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("network", 0);
  }
  setSignedOut(response.status === 401);
  if (response.status === 401) throw new ApiError("signed-out", 401);
  /** @type {any} */
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    if (signal?.aborted) throw new ApiError("network", 0);
  }
  if (!response.ok)
    throw new ApiError(typeof payload?.error === "string" ? payload.error : "internal", response.status);
  return payload;
}

const item = (/** @type {string} */ id) => `/api/items/${encodeURIComponent(id)}`;

/** @type {Promise<Counts> | null} */
let countsInFlight = null;

/**
 * Callers asking while a request is in flight share it, so the navigation and the page refreshing together fetch once.
 * @returns {Promise<Counts>}
 */
export function getCounts() {
  countsInFlight ??= readLive("/api/counts").finally(() => {
    countsInFlight = null;
  });
  return countsInFlight;
}

/**
 * @param {Record<string, string | undefined>} filters
 * @returns {Promise<{ items: ItemSummary[], next: string | null }>}
 */
export function listItems(filters) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) query.set(name, value);
  const suffix = query.size > 0 ? `?${query}` : "";
  return readLive(`/api/items${suffix}`);
}

/**
 * Reading an item marks it read.
 * @param {string} id
 * @returns {Promise<ItemDetail>}
 */
export const getItem = id => request("GET", item(id));

/**
 * @param {string} id
 * @param {{ read?: boolean, starred?: boolean, archived?: boolean, junk?: boolean, replyOwed?: false }} change
 * @returns {Promise<ItemDetail>}
 */
export const patchItem = (id, change) => request("PATCH", item(id), change);

/** @param {string} id */
export const deleteItem = id => request("DELETE", item(id));

/**
 * @param {string} id
 * @param {string} text
 */
export const sendReply = (id, text) => request("POST", `${item(id)}/replies`, { text });

/**
 * @param {string} id
 * @returns {Promise<IssueDraft>}
 */
export const getIssueDraft = id => request("GET", `${item(id)}/issue-draft`);

/**
 * @param {string} id
 * @param {IssueDraft} draft
 * @returns {Promise<{ number: number, url: string }>}
 */
export const createIssue = (id, draft) => request("POST", `${item(id)}/issue`, draft);

/**
 * @param {string} id
 * @param {string} excerpt
 * @returns {Promise<{ id: string }>}
 */
export const createExcerpt = (id, excerpt) => request("POST", `${item(id)}/testimonials`, { excerpt });

/** @param {string} testimonialId */
export const approveTestimonial = testimonialId =>
  request("POST", `/api/testimonials/${encodeURIComponent(testimonialId)}/approve`);

/** @param {string} testimonialId */
export const withdrawTestimonial = testimonialId =>
  request("POST", `/api/testimonials/${encodeURIComponent(testimonialId)}/withdraw`);

/** @typedef {import("../releases/store.js").Release & { approveUrl?: string | null, runUrl?: string }} Release */
/** @typedef {import("../releases/outcome.js").Step} Step */
/** @typedef {{ release: Release, approveUrl: string | null, pulls: { number: number, title: string, url: string }[], checks: { conclusion: "success" | "failure" | "pending" | "unknown", url: string | null }, redeploy: boolean, reason: string | null }} ReleaseDetail */

/**
 * @param {{ state?: string, product?: string }} [filter]
 * @returns {Promise<{ releases: Release[] }>}
 */
export const listReleases = ({ state, product } = {}) => {
  const query = new URLSearchParams({ ...(state && { state }), ...(product && { product }) });
  return readLive(`/api/releases${query.size ? `?${query}` : ""}`);
};

/** @typedef {import("../signals/read.js").RequestFigures} RequestFigures */
/** @typedef {import("../signals/read.js").ProductDetail & { slug: string }} ProductDetail */

/**
 * A product's health with each monitor, its usage over 90 days, and its gated repositories.
 * @param {string} route
 * @returns {Promise<ProductDetail>}
 */
export const getProduct = route => readLive(`/api/products/${encodeURIComponent(route)}`);

/** @typedef {import("../signals/breakdown.js").Breakdown} Breakdown */

/**
 * One of a product's usage figures broken down by its dimensions.
 * @param {string} route
 * @param {string} metric
 * @returns {Promise<Breakdown>}
 */
export const getBreakdown = (route, metric) =>
  request("GET", `/api/products/${encodeURIComponent(route)}/usage/${encodeURIComponent(metric)}`);

/**
 * @param {string} id
 * @returns {Promise<ReleaseDetail>}
 */
export const getRelease = id => request("GET", `/api/releases/${encodeURIComponent(id)}`);

/**
 * How far an approved release has got, read from GitHub now.
 * @param {string} id
 * @returns {Promise<{ release: Release, step: Step | null }>}
 */
export const getReleaseProgress = id => request("GET", `/api/releases/${encodeURIComponent(id)}/progress`);

/** @param {string} id */
export const dismissRelease = id => request("POST", `/api/releases/${encodeURIComponent(id)}/dismiss`);

/**
 * @param {string} id
 * @param {"approve" | "reject"} decision
 * @param {string} note
 * @returns {Promise<{ release: Release }>}
 */
export const decideRelease = (id, decision, note) =>
  request("POST", `/api/releases/${encodeURIComponent(id)}/${decision}`, note ? { note } : {});

/** @typedef {import("../products/climbing-logbook.js").Climbs} Climbs */

/**
 * What one of a product's own hub pages shows.
 * @param {string} route
 * @param {string} path
 * @returns {Promise<any>}
 */
/** @typedef {import("../guardian/read.js").Guardian} Guardian */
/** @typedef {import("../guardian/read.js").FailingRepository} FailingRepository */

/** @returns {Promise<Guardian>} */
export const getRepositories = () => readLive("/api/repositories");

export const getProductPage = (route, path) =>
  request("GET", `/api/products/${encodeURIComponent(route)}/${encodeURIComponent(path)}`);

/** @typedef {import("../testers/store.js").Tester} Tester */

const testers = (/** @type {string} */ route) => `/api/products/${encodeURIComponent(route)}/testers`;

/**
 * @param {string} route
 * @returns {Promise<import("../testers/store.js").TesterLists>}
 */
export const getTesters = route => request("GET", testers(route));

/** @param {string} route */
export const deleteTesters = route => request("DELETE", testers(route));

/**
 * Says these testers are on the store's list, which invites them.
 * @param {string} route
 * @param {string[]} ids
 * @returns {Promise<{ invited: number, failed: number }>}
 */
export const testersAdded = (route, ids) => request("POST", `${testers(route)}/added`, { ids });

/** @param {string} route @param {string[]} ids */
export const testersTakenOff = (route, ids) => request("POST", `${testers(route)}/taken-off`, { ids });

/** @param {string} route */
export const sendTestEmails = route => request("POST", `${testers(route)}/test-emails`);

/** @param {string} slug @param {string} part */
const partPath = (slug, part) => `/api/products/${encodeURIComponent(slug)}/parts/${encodeURIComponent(part)}`;

/**
 * Starts Promote for a part's beta. Which tag is decided on the server. It always sends a body, because Android labels
 * a request without one as a form.
 * @param {string} slug
 * @param {string} part
 * @param {{ skipAlpha?: boolean }} [options] releases a version testers haven't had
 * @returns {Promise<{ tag: string, started: boolean, release: Release | null }>}
 */
export const promotePart = (slug, part, options = {}) => request("POST", `${partPath(slug, part)}/promote`, options);

/**
 * Starts Promote to Alpha for a part's newest approved release. Which tag is decided on the server.
 * @type {typeof promotePart}
 */
export const promotePartToAlpha = (slug, part) => request("POST", `${partPath(slug, part)}/promote-alpha`, {});

/**
 * @typedef {{
 *   settings: Record<import("../notifications/settings.js").Kind, boolean>,
 *   devices: import("../notifications/devices.js").Device[],
 *   pushKey: string | null,
 * }} Notifications
 */

/** @returns {Promise<Notifications>} */
export const getNotifications = () => request("GET", "/api/notifications");

/**
 * @param {import("../notifications/settings.js").Kind} kind
 * @param {boolean} on
 */
export const changeNotificationSetting = (kind, on) => request("PUT", `/api/notifications/settings/${kind}`, { on });

/**
 * @param {{ name: string, endpoint: string, p256dh: string, auth: string }} browser
 * @returns {Promise<{ id: string }>}
 */
export const addDevice = browser => request("POST", "/api/notifications/devices", browser);

/** @param {string} id */
export const removeDevice = id => request("DELETE", `/api/notifications/devices/${encodeURIComponent(id)}`);

/** @param {string} id */
export const testDevice = id => request("POST", `/api/notifications/devices/${encodeURIComponent(id)}/test`);
