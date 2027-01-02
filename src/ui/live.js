import { append } from "./dom.js";
import { isSignedOut } from "./signed-out.js";

export const REFRESH_MS = 60_000;

/** @type {Set<() => unknown>} */
const listeners = new Set();
/** @type {ReturnType<typeof setInterval> | null} */
let timer = null;
/** @type {Promise<void> | null} */
let running = null;
const TICK_LIMIT_MS = REFRESH_MS / 2;
let again = false;
const RETRY_MS = 5_000;
const RETRIES = 3;
let retries = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let retry = null;

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const stamp = document.createElement("time");
stamp.className = "updated muted";

/**
 * Runs every listener once. A tick asked for while one runs follows it, so a change made meanwhile isn't missed. The
 * page says it updated only when every listener succeeded; one that hasn't settled in half a minute counts as failed,
 * so a stalled request can't stop later ticks. A tick that failed is tried again shortly.
 * @returns {Promise<void>}
 */
function tick() {
  if (running) {
    again = true;
    return running;
  }
  const settled = Promise.allSettled([...listeners].map(listener => Promise.resolve().then(listener)));
  const limit = new Promise(resolve => setTimeout(() => resolve(null), TICK_LIMIT_MS));
  running = Promise.race([settled, limit]).then(results => {
    if (results?.every(result => result.status === "fulfilled")) {
      retries = 0;
      markUpdated();
    } else retrySoon();
    running = null;
    if (again) {
      again = false;
      tick();
    }
  });
  return running;
}

/** Refreshes again in a few seconds, a few times at most before leaving it to the next minute's tick. */
export function retrySoon() {
  if (retry || retries === RETRIES || isSignedOut() || document.visibilityState !== "visible") return;
  retries += 1;
  retry = setTimeout(() => {
    retry = null;
    tick();
  }, RETRY_MS);
}

function schedule() {
  if (timer) clearInterval(timer);
  timer = listeners.size > 0 && document.visibilityState === "visible" ? setInterval(tick, REFRESH_MS) : null;
}

document.addEventListener("visibilitychange", () => {
  schedule();
  if (retry) clearTimeout(retry);
  retry = null;
  retries = 0;
  if (document.visibilityState === "visible") tick();
});

/**
 * Calls `listener` every minute while the page is visible, at once when it becomes visible again, and after a change
 * Engage made itself. A listener that throws or rejects leaves "Updated" at the last time every listener succeeded.
 * @param {() => unknown} listener
 * @returns {() => void} stops calling it
 */
export function onRefresh(listener) {
  listeners.add(listener);
  schedule();
  return () => {
    listeners.delete(listener);
    schedule();
  };
}

/** Refreshes everything on screen now, for after a change Engage made itself. */
export const refreshNow = () => tick();

/** "Updated 14:32", for the top bar. A page that doesn't refresh itself hides it, and one that does shows it. */
export const updatedStamp = () => stamp;

/** Sets "Updated" to now, for a page's first load. */
export function markUpdated() {
  const at = new Date();
  stamp.dateTime = at.toISOString();
  stamp.textContent = `Updated ${CLOCK.format(at)}`;
}

const FIELDS = "input, textarea, select, [contenteditable]";

/**
 * Shows `children` in `root` if they differ from what's there, leaving it alone while someone is typing in a field
 * inside it. Focus stays on the same control when the redraw still has it, and is never moved to a different one.
 * @param {HTMLElement} root
 * @param {(import("./dom.js").Child | import("./dom.js").Child[])[]} children
 * @returns {boolean} whether `root` now shows `children`
 */
export function redraw(root, children) {
  const next = /** @type {HTMLElement} */ (root.cloneNode(false));
  append(next, children);
  if (next.innerHTML === root.innerHTML) return true;
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && root.contains(active) ? active : null;
  if (inside?.matches(FIELDS)) return false;
  const key = inside && focusKey(root, inside);
  root.replaceChildren(...next.childNodes);
  if (key) findByKey(root, key)?.focus({ preventScroll: true });
  return true;
}

/**
 * @typedef {{ scope: string | null, href: string | null, id: string, tag: string, text: string | null, index: number }} FocusKey
 */

/**
 * What identifies a focused control across a redraw: the row or panel it's in, and its id, or its address and label.
 * @param {HTMLElement} root
 * @param {HTMLElement} element
 * @returns {FocusKey}
 */
function focusKey(root, element) {
  /** @type {FocusKey} */
  const key = {
    scope: scopeOf(root, element),
    href: element.getAttribute("href"),
    id: element.id,
    tag: element.tagName,
    text: element.textContent,
    index: 0,
  };
  key.index = candidates(root, key).indexOf(element);
  return key;
}

/**
 * A selector for the row, or failing that the panel, holding `element` inside `root`.
 * @param {HTMLElement} root
 * @param {HTMLElement} element
 * @returns {string | null}
 */
function scopeOf(root, element) {
  for (const attribute of ["data-id", "aria-labelledby"]) {
    const holder = element.closest(`[${attribute}]`);
    if (holder && holder !== root && root.contains(holder))
      return `[${attribute}="${CSS.escape(holder.getAttribute(attribute) ?? "")}"]`;
  }
  return null;
}

/**
 * @param {HTMLElement} root
 * @param {FocusKey} key
 * @returns {Element[]}
 */
function candidates(root, key) {
  const scopes = key.scope === null ? [root] : [...root.querySelectorAll(key.scope)];
  return scopes
    .flatMap(scope => [...scope.querySelectorAll(key.tag)])
    .filter(candidate => candidate.getAttribute("href") === key.href && candidate.textContent === key.text);
}

/**
 * The control matching `key`. Links with the same address and label go to the same place, so one of several is
 * fine; a button is restored only when exactly one matches, because two with one label act on different things.
 * @param {HTMLElement} root
 * @param {FocusKey} key
 * @returns {HTMLElement | null}
 */
function findByKey(root, key) {
  const found = key.id
    ? root.querySelector(`#${CSS.escape(key.id)}`)
    : (() => {
        const matches = candidates(root, key);
        if (matches.length === 1) return matches[0];
        return key.href === null ? null : (matches[Math.min(key.index, matches.length - 1)] ?? null);
      })();
  return found instanceof HTMLElement ? found : null;
}
