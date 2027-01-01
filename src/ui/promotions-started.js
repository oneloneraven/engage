import { listReleases } from "./api.js";
import { REFRESH_MS, refreshNow } from "./live.js";

const POLL_MS = 3_000;
const SLOW_AFTER_MS = 2 * 60_000;
/** As long as the server holds its claim on the tag, after which Promote can be pressed again. */
const FORGET_AFTER_MS = 10 * 60_000;

/**
 * @typedef {import("./api.js").Release} Release
 * @typedef {{ slug: string, part: string, repo: string, tag: string, kind: "alpha" | "production" }} Promotion
 * @typedef {Promotion & { at: number, before: Set<string>, slow: boolean }} Started
 */

/** The promotions this tab started that GitHub hasn't asked to be approved yet. @type {Map<string, Started>} */
const started = new Map();
/** @type {Set<() => void>} */
const listeners = new Set();
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
let polling = false;

/** @param {string} slug @param {string} part */
const keyOf = (slug, part) => `${slug}/${part}`;

/** @param {Started} entry */
const ageOf = entry => Date.now() - entry.at;

/** @param {Promotion} promotion @param {Release[]} releases */
function releasesOf({ repo, tag, kind }, releases) {
  const field = kind === "alpha" ? "alphaTag" : "promoteTag";
  return releases.filter(release => release[field] === tag && release.repo.toLowerCase() === repo.toLowerCase());
}

function notify() {
  for (const listener of listeners) listener();
}

/**
 * Remembers a promotion until its release is listed.
 * @param {Promotion} promotion
 * @param {Release[]} releases those listed when it started, none of which can be its release
 */
export function recordStarted(promotion, releases) {
  const before = new Set(releasesOf(promotion, releases).map(release => release.id));
  started.set(keyOf(promotion.slug, promotion.part), { ...promotion, at: Date.now(), before, slow: false });
  schedule();
  notify();
}

/**
 * The promotion of a part still waiting for its release; `slow` once GitHub is later than it should be.
 * @param {string} slug
 * @param {string} part
 */
export function startedFor(slug, part) {
  const entry = started.get(keyOf(slug, part));
  if (!entry || ageOf(entry) >= FORGET_AFTER_MS) return null;
  return { ...entry, slow: ageOf(entry) >= SLOW_AFTER_MS };
}

/**
 * Forgets each promotion whose release is now listed, whatever has become of it.
 * @param {Release[]} releases
 * @returns {boolean} whether any was forgotten
 */
export function settle(releases) {
  let settled = false;
  for (const [key, entry] of started)
    if (releasesOf(entry, releases).some(release => !entry.before.has(release.id))) settled = started.delete(key);
  return settled;
}

/**
 * Calls `listener` when what a row should say about a started promotion changes by itself.
 * @param {() => void} listener
 * @returns {() => void} stops calling it
 */
export function onStarted(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (polling || !started.size) return;
  const entries = [...started.values()];
  const wait = entries.some(entry => ageOf(entry) < SLOW_AFTER_MS)
    ? POLL_MS
    : Math.max(0, Math.min(REFRESH_MS, ...entries.map(entry => FORGET_AFTER_MS - ageOf(entry))));
  timer = setTimeout(poll, wait);
}

/** Marks the late ones and drops the expired, and says whether any is still worth asking about quickly. */
function age() {
  let quick = false;
  let changed = false;
  for (const [key, entry] of started) {
    if (ageOf(entry) >= FORGET_AFTER_MS) changed = started.delete(key);
    else if (ageOf(entry) < SLOW_AFTER_MS) quick = true;
    else if (!entry.slow) {
      entry.slow = true;
      changed = true;
    }
  }
  if (changed) notify();
  return quick;
}

async function poll() {
  timer = null;
  polling = true;
  try {
    if (document.visibilityState !== "visible") return;
    const quick = age();
    if (!started.size) return;
    let answered = false;
    try {
      answered = settle((await listReleases({ state: "active" })).releases);
    } catch {}
    if (quick || answered) await refreshNow();
  } finally {
    polling = false;
    schedule();
  }
}
