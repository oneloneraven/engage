const KIND_LABELS = { issue: "Issue report", feedback: "Feedback", email: "Email" };
const SOURCE_LABELS = { web: "Website", app: "App", email: "Email" };
const TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const SHORT_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
const DAY = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" });

/** @param {string} kind */
export const kindLabel = kind => KIND_LABELS[/** @type {keyof typeof KIND_LABELS} */ (kind)] ?? kind;

/** @param {string} source */
export const sourceLabel = source => SOURCE_LABELS[/** @type {keyof typeof SOURCE_LABELS} */ (source)] ?? source;

/** @param {string} iso */
export const formatTime = iso => TIME.format(new Date(iso));

/** @param {string} iso */
export const formatDay = iso => DAY.format(new Date(iso));

const DAY_MS = 86_400_000;
const dayFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeZone: "Europe/London" });

/** The UK calendar day, as a number of days. @param {Date} at */
function ukDay(at) {
  const [day, month, year] = dayFormat.format(at).split("/").map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/** The heading a message sits under in the inbox, by UK date. @param {string} iso @param {Date} [now] */
export function dayGroup(iso, now = new Date()) {
  const ago = ukDay(now) - ukDay(new Date(iso));
  return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : "Earlier";
}

/** When a message came: the time today or yesterday, or the day, with its year if that isn't this one. @param {string} iso @param {Date} [now] */
export function mailTime(iso, now = new Date()) {
  const at = new Date(iso);
  if (dayGroup(iso, now) !== "Earlier") return CLOCK.format(at);
  const format = ukYear(at) === ukYear(now) ? SHORT_DAY : DAY;
  return format.format(at);
}

/** @param {Date} at */
const ukYear = at => dayFormat.format(at).slice(-4);

/** Who a message is from: their name, or the address they wrote from. @param {{ contactName: string | null, contactEmail: string | null }} item */
export const senderName = item => item.contactName?.trim() || item.contactEmail || "No name given";

/** @param {number} bytes */
export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const HEALTH_WORDS = {
  healthy: "Healthy",
  degraded: "Degraded",
  failing: "Failing",
  unmonitored: "Not monitored",
  unknown: "Unknown",
};

/** @param {string} status */
export const healthWord = status => HEALTH_WORDS[/** @type {keyof typeof HEALTH_WORDS} */ (status)] ?? "Unknown";

/**
 * The colour of a status dot: the default for fine, then attention, danger, or muted for anything not known.
 * @typedef {"" | "attention" | "danger" | "muted"} Tone
 */

/**
 * @param {Record<string, Tone>} tones
 * @param {string} status
 * @returns {Tone}
 */
const toneOf = (tones, status) => (Object.hasOwn(tones, status) ? tones[status] : "muted");

/** @param {string} status */
export const healthTone = status => toneOf({ healthy: "", degraded: "attention", failing: "danger" }, status);

/** @param {string} status */
export const monitorTone = status =>
  toneOf({ up: "", recovering: "attention", incident: "attention", down: "danger" }, status);

const COUNT = new Intl.NumberFormat("en-GB");

/** @param {number} value */
export const formatCount = value => COUNT.format(value);

const COMPACT = new Intl.NumberFormat("en-GB", {
  notation: "compact",
  compactDisplay: "long",
  maximumSignificantDigits: 3,
});
const MB = 1_000_000;

const PLAN_LABELS = {
  requests: "Worker requests",
  "cpu-ms": "Worker CPU time",
  "rows-read": "Database rows read",
  "rows-written": "Database rows written",
  "storage-bytes": "Database storage",
};

/** @typedef {keyof typeof PLAN_LABELS} PlanMetric */

/** @param {PlanMetric} metric */
export const planLabel = metric => PLAN_LABELS[metric];

/**
 * A plan figure in its own unit. Cloudflare bills storage in decimal gigabytes.
 * @param {PlanMetric} metric
 * @param {number} value
 */
export function planAmount(metric, value) {
  if (metric === "cpu-ms") return `${COUNT.format(Math.round(value / 1000))} s`;
  if (metric !== "storage-bytes") return COMPACT.format(value);
  return value >= 1000 * MB ? `${COMPACT.format(value / (1000 * MB))} GB` : `${COMPACT.format(value / MB)} MB`;
}

/**
 * How much of an allowance is used, never rounded down to nothing.
 * @param {number} used
 * @param {number} included
 */
export function planShare(used, included) {
  const share = (used / included) * 100;
  return share > 0 && share < 1 ? "Under 1%" : `${Math.round(share)}%`;
}

/**
 * How long something has waited, in the largest whole unit.
 * @param {string} iso
 * @param {number} [now]
 */
export function waitedFor(iso, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * @param {string} iso
 * @param {number} [now]
 */
export const agoText = (iso, now = Date.now()) =>
  now - Date.parse(iso) < 60_000 ? "just now" : `${waitedFor(iso, now)} ago`;

/**
 * A list row has no message text, so it is named by its subject or, failing that, what it is and who it is from.
 * @param {{ subject: string | null, kind: string, contactName: string | null }} item
 */
export function itemTitle(item) {
  if (item.subject?.trim()) return item.subject.trim();
  return item.contactName ? `${kindLabel(item.kind)} from ${item.contactName}` : kindLabel(item.kind);
}

/**
 * @param {{ subject: string | null, kind: string, contactName: string | null, messages: { direction: string, bodyText: string }[] }} item
 */
export function itemHeading(item) {
  if (item.subject?.trim()) return item.subject.trim();
  const first = item.messages
    .find(message => message.direction === "in")
    ?.bodyText.split("\n")
    .find(line => line.trim())
    ?.trim();
  if (!first) return itemTitle(item);
  const characters = [...first];
  return characters.length > 90 ? `${characters.slice(0, 89).join("")}…` : first;
}

/**
 * @param {{ since: string, releases: number | null }} beta
 * @param {number} [now]
 */
export function leadText({ since, releases }, now = Date.now()) {
  const count = releases ? `${releases} ${releases === 1 ? "release" : "releases"}, ` : "";
  return `${count}${waitedFor(since, now)} ahead`;
}

/**
 * How far a pre-release is ahead of production, or how long it has been there when production isn't known.
 * @param {{ since: string, production: string | null, releases: number | null }} beta
 * @param {number} [now]
 */
export const aheadText = (beta, now = Date.now()) =>
  beta.production ? `${leadText(beta, now)} of production` : `First seen ${waitedFor(beta.since, now)} ago`;

/**
 * An environment's name to show: GitHub's "beta" is where a pre-release goes.
 * @param {string} environment
 */
export const environmentName = environment => (environment === "beta" ? "pre-release" : environment);

const UNITS = /** @type {Record<string, [string, string]>} */ ({
  visits: ["visit", "visits"],
  downloads: ["download", "downloads"],
  "site-downloads": ["download", "downloads"],
  "active-users": ["active climber", "active climbers"],
});

/**
 * A usage figure with its unit, or the bare number for a metric with no known unit.
 * @param {string} metric
 * @param {number} value
 */
export function usageText(metric, value) {
  const unit = Object.hasOwn(UNITS, metric) ? UNITS[metric][value === 1 ? 0 : 1] : "";
  return `${formatCount(value)}${unit && ` ${unit}`}`;
}

/** @param {number | null} change */
export function usageChange(change) {
  if (change === null) return "";
  if (change === 0) return "Same as previous 30 days";
  return `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% on previous 30 days`;
}

/**
 * How far a usage figure goes: today's count so far, or whether it takes in today.
 * @param {{ today: number | null, current: boolean }} metric
 */
export function todayText({ today, current }) {
  if (today !== null) return `${formatCount(today)} so far today`;
  return current ? "Up to date today" : "Up to yesterday";
}

/** @param {{ errorRate: number | null, p95Ms: number | null }} requests */
export function requestText({ errorRate, p95Ms }) {
  return [
    p95Ms !== null && `p95 ${formatCount(p95Ms)} ms`,
    errorRate !== null && `${(errorRate * 100).toFixed(1)}% errors`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const MONITOR_WORDS = {
  up: "Up",
  down: "Down",
  recovering: "Recovering",
  incident: "Open incident",
  paused: "Paused",
  pending: "Waiting for its first check",
  maintenance: "In maintenance",
  missing: "Not in Better Stack",
  unknown: "Unknown",
};

/** @param {string} status */
export const monitorWord = status => MONITOR_WORDS[/** @type {keyof typeof MONITOR_WORDS} */ (status)] ?? "Unknown";

const RELEASE_WORDS = {
  pending: "Waiting",
  approved: "Approved",
  rejected: "Rejected",
  expired: "Expired",
};

/** @param {string} state */
export const releaseWord = state => RELEASE_WORDS[/** @type {keyof typeof RELEASE_WORDS} */ (state)] ?? state;

const CELL_WORDS = { pass: "Pass", fail: "Fail", unknown: "Unknown", skipped: "Skipped", "n/a": "Doesn't apply" };

/** @param {string} status */
export const cellWord = status => CELL_WORDS[/** @type {keyof typeof CELL_WORDS} */ (status)] ?? "Unknown";

/** @param {number} failing */
export const checksFailing = failing => (failing === 1 ? "1 check failing" : `${failing} checks failing`);

/**
 * Where a release goes. Deaftly's releases all wait on one environment, so a promotion says which it is.
 * @param {{ environment: string, promoteTag?: string | null, alphaTag?: string | null }} release
 */
export function destination({ environment, promoteTag, alphaTag }) {
  if (alphaTag) return "Alpha";
  return promoteTag ? "Production" : environmentName(environment);
}
