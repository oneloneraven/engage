import { decideRelease, dismissRelease, getReleaseProgress } from "./api.js";
import { failure, guarded, h, icon } from "./dom.js";
import { destination, releaseWord } from "./format.js";
import { redraw, refreshNow } from "./live.js";

/**
 * @typedef {import("./api.js").Release} Release
 * @typedef {"waiting" | "confirming" | "unconfirmed" | import("./api.js").Step} Progress
 * @typedef {{ release: Release | null, progress: Progress | null, problem: string | null }} Known
 */

const KEY = "engage.approving";
const RETURN_MS = 30 * 60_000;
const POLL_MS = 5000;
const POLL_FOR_MS = 30 * 60_000;
const RETRY_MS = 2000;
const TRIES = 3;
/** As long as the server keeps asking GitHub how a release ended. */
const TRACKED_MS = 7 * 86_400_000;
const NOT_APPROVED = "release-not-approved-in-coraxia";
const NO_APPROVAL =
  "Coraxia hasn't recorded an approval for this release yet. If you approved it, check again in a moment; if not, approve it in Coraxia.";

/** What this tab knows about a release beyond what the last refresh said. @type {Map<string, Known>} */
const known = new Map();
/** @type {Set<(id: string) => void>} */
const listeners = new Set();
/** @type {Map<string, Release>} the releases on the page that are on their way out */
let going = new Map();
/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;

const announcer = h("div", { class: "visually-hidden", role: "status", id: "release-progress" });
/** Says each change once to screen readers. It stays in the page, outside anything redrawn. */
export const progressAnnouncer = () => announcer;

/** Says `text` to screen readers. @param {string} text */
export const announce = text => {
  announcer.textContent = text;
};

/** @param {Release} release */
export const versionOf = release => release.ref ?? release.sha.slice(0, 7);

/** What the last step is called: infrastructure has no version to be live, and Google still reviews an Alpha. @param {Release | null} release */
const liveWord = release =>
  release?.alphaTag ? "Sent to Google" : release?.environment === "infra" ? "Applied" : "Live";

/** @param {Release | null} release */
function words(release) {
  return /** @type {Record<Progress, string>} */ ({
    waiting: "Waiting for your approval",
    confirming: "Confirming approval",
    unconfirmed: "Not approved yet",
    approved: "Approved",
    deploying: "Deploying",
    live: liveWord(release),
    failed: "Failed",
  });
}

/** How settled a release is. A refresh that started before a change can't undo it. @param {Release} release */
const settled = release => (release.state === "pending" ? 0 : release.outcome ? 2 : 1);

/**
 * The newest of what a refresh said about a release and what this tab has seen since.
 * @param {Release} release
 * @returns {Release}
 */
export function latest(release) {
  const seen = known.get(release.id)?.release;
  return seen && settled(seen) > settled(release) ? seen : release;
}

/**
 * Where a release has got to, or null for one that was rejected or expired.
 * @param {Release} given
 * @returns {Progress | null}
 */
export function progressOf(given) {
  const release = latest(given);
  const seen = known.get(release.id);
  if (release.state === "pending") return seen?.progress ?? "waiting";
  if (release.state !== "approved") return null;
  if (release.outcome) return release.outcome;
  return seen?.progress === "deploying" ? "deploying" : "approved";
}

/** Why an approval couldn't be confirmed, if it couldn't. @param {string} id */
export const problemWith = id => known.get(id)?.problem ?? null;

/** Releases this tab saw finish, which a refresh no longer lists. @param {Release[]} listed */
export function withFinished(listed) {
  const ids = new Set(listed.map(release => release.id));
  const finished = [...known.values()].flatMap(({ release }) => (release?.outcome === "live" ? [release] : []));
  return [...listed, ...finished.filter(release => !ids.has(release.id))];
}

/** @param {string} id @param {Partial<Known>} change */
function learn(id, change) {
  const before = known.get(id) ?? { release: null, progress: null, problem: null };
  const after = { ...before, ...change };
  known.set(id, after);
  if (after.progress === before.progress && after.problem === before.problem) return;
  const { release, progress, problem } = after;
  if (progress)
    announcer.textContent = [release && versionOf(release), problem ?? words(release)[progress]]
      .filter(Boolean)
      .join(": ");
  for (const listener of listeners) listener(id);
}

/**
 * Calls `listener` with a release's id whenever how far it has got changes.
 * @param {(id: string) => void} listener
 * @returns {() => void} stops calling it
 */
export function onProgress(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Follows these releases while they go out, in place of any followed before.
 * @param {Release[]} releases what the page shows
 */
export function follow(releases) {
  going = new Map(
    releases
      .map(latest)
      .filter(release => release.state === "approved" && !release.outcome)
      .filter(release => Date.now() - Date.parse(release.decidedAt ?? "") < POLL_FOR_MS)
      .map(release => [release.id, release]),
  );
  if (going.size && !timer) timer = setTimeout(poll, 0);
}

async function poll() {
  if (document.visibilityState === "visible") await Promise.all([...going.keys()].map(check));
  timer = going.size ? setTimeout(poll, POLL_MS) : null;
}

/** @param {string} id */
async function check(id) {
  try {
    const { release, step } = await getReleaseProgress(id);
    if (!going.has(id)) return;
    const isOver = release.state !== "approved" || release.outcome !== null;
    if (isOver || Date.now() - Date.parse(release.decidedAt ?? "") >= POLL_FOR_MS) going.delete(id);
    const wasDeploying = known.get(id)?.progress === "deploying";
    learn(id, { release, progress: wasDeploying && step === "approved" ? "deploying" : step });
    if (isOver) refreshNow();
  } catch {}
}

/** Forgets what has settled, for when you leave a page. An approval being confirmed carries over to the next. */
export function leavePage() {
  going = new Map();
  for (const [id, { progress }] of known) if (progress !== "confirming" && progress !== "unconfirmed") known.delete(id);
}

/**
 * Asks Engage to finish the approval Coraxia may now hold, and says how it went wherever the release is shown.
 * @param {string} id
 * @param {{ expected: boolean, tries?: number }} options whether you've just approved it, so a missing approval is worth saying
 */
export async function finishApproval(id, { expected, tries = TRIES }) {
  if (known.get(id)?.progress === "confirming") return;
  learn(id, { progress: "confirming", problem: null });
  for (let attempt = 1; ; attempt++) {
    try {
      const { release } = await decideRelease(id, "approve", "");
      learn(id, { release, progress: "approved" });
      refreshNow();
      return;
    } catch (error) {
      const { code, message } = /** @type {Error & { code?: string }} */ (error);
      if (code === "release-not-pending") {
        known.delete(id);
        for (const listener of listeners) listener(id);
        refreshNow();
        return;
      }
      if (code !== NOT_APPROVED) {
        learn(id, { progress: "unconfirmed", problem: message });
        return;
      }
      if (!expected) {
        learn(id, { progress: null });
        return;
      }
      if (attempt >= tries) {
        learn(id, { progress: "unconfirmed", problem: NO_APPROVAL });
        return;
      }
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
    }
  }
}

/** Whether this tab has already asked about a release since the page opened. @param {string} id */
export const hasAsked = id => known.has(id);

/** @param {string} id */
function rememberApproving(id) {
  const from = `${location.pathname}${location.search}${location.hash}`;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ id, from, at: Date.now() }));
  } catch {}
}

/**
 * The page this tab left to approve the release, if it left in the last half hour. It's forgotten once it's read, and
 * only an address of Engage's own counts.
 * @param {string} id
 * @returns {string | null}
 */
export function pageApprovedFrom(id) {
  try {
    const left = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (left?.id !== id) return null;
    sessionStorage.removeItem(KEY);
    if (!(Date.now() - left.at < RETURN_MS) || typeof left.from !== "string") return null;
    const { origin, pathname, search, hash } = new URL(left.from, location.origin);
    return left.from.startsWith("/") && origin === location.origin ? `${pathname}${search}${hash}` : null;
  } catch {
    return null;
  }
}

/**
 * The link that goes to Coraxia to approve a release, and remembers where you were.
 * @param {Release} release
 * @param {string} text
 * @param {{ small?: boolean, about?: string, tone?: "attention" | "primary" }} [options]
 */
export function approveLink(release, text, { small = true, about = versionOf(release), tone = "attention" } = {}) {
  const attributes = { class: `cs-button${small ? " cs-small" : ""} cs-${tone}`, href: release.approveUrl ?? "" };
  const link = h("a", attributes, text, small && h("span", { class: "visually-hidden" }, ` ${about}`));
  link.addEventListener("click", () => rememberApproving(release.id));
  return link;
}

/** @param {Release} release */
export const checkAgain = release =>
  guarded(
    h(
      "button",
      { type: "button", class: "cs-button cs-small" },
      "Check again",
      h("span", { class: "visually-hidden" }, ` ${versionOf(release)}`),
    ),
    () => finishApproval(release.id, { expected: true, tries: 1 }),
  );

/**
 * The steps a release goes through, with the one it's on.
 * @param {Release} given
 */
export function progressSteps(given) {
  const release = latest(given);
  const progress = progressOf(release);
  const all = words(release);
  if (progress === "confirming")
    return h(
      "span",
      { class: "steps" },
      h("span", { class: "now" }, h("i", { "aria-hidden": "true" }), all.confirming),
    );
  if (progress === "failed") return h("span", { class: "steps" }, h("span", { class: "failed" }, all.failed));
  const order = /** @type {const} */ (["approved", "deploying", "live"]);
  const done = progress === "live" ? order.length : 1;
  const now = progress === "deploying" ? 1 : -1;
  return h(
    "span",
    { class: "steps" },
    order.map((step, index) =>
      h(
        "span",
        { class: index < done ? "done" : index === now ? "now" : "next" },
        index < done ? icon("m5 12 5 5 9-10") : h("i", { "aria-hidden": "true" }),
        all[step],
        h("span", { class: "visually-hidden" }, index < done ? " done" : index === now ? " now" : " to come"),
      ),
    ),
  );
}

/** Whether Engage knows how an approved release went, or is still finding out. @param {Release} given */
export function isTracked(given) {
  const release = latest(given);
  if (release.state !== "approved") return false;
  return Boolean(release.outcome) || Date.now() - Date.parse(release.decidedAt ?? "") < TRACKED_MS;
}

/** A release's state in a word, for the history. @param {Release} given */
export function stateWord(given) {
  const release = latest(given);
  if (!isTracked(release)) return releaseWord(release.state);
  return release.outcome ? words(release)[release.outcome] : "Going out";
}

/**
 * What a release's row says, and what can be done about it there.
 * @param {Release} given
 * @returns {{ title: string, detail: import("./dom.js").Child, actions: import("./dom.js").Child[] }}
 */
export function releaseRow(given) {
  const release = latest(given);
  const version = versionOf(release);
  const where = destination(release);
  const progress = progressOf(release);
  if (progress === "waiting" || progress === "unconfirmed")
    return {
      title: `${version} is waiting to go to ${where}`,
      detail: problemWith(release.id) ? h("span", { class: "amber" }, problemWith(release.id)) : release.repo,
      actions: [
        progress === "unconfirmed" && checkAgain(release),
        release.approveUrl && approveLink(release, "Approve release"),
      ],
    };
  if (progress === "failed")
    return {
      title: `${version} failed on its way to ${where}`,
      detail: progressSteps(release),
      actions: [runLink(release), dismissButton(release)],
    };
  return {
    title: progress === "live" ? `${version} went to ${where}` : `${version} is going to ${where}`,
    detail: progressSteps(release),
    actions: [],
  };
}

/** @param {Release} release */
export const runLink = release =>
  release.runUrl &&
  h(
    "a",
    { class: "cs-button cs-small", href: release.runUrl, target: "_blank", rel: "noopener noreferrer" },
    "Open the run on GitHub",
    h("span", { class: "visually-hidden" }, ` for ${versionOf(release)}`),
  );

/** @param {Release} release */
export function dismissButton(release) {
  const button = h(
    "button",
    { type: "button", class: "cs-button cs-small" },
    "Dismiss",
    h("span", { class: "visually-hidden" }, ` ${versionOf(release)}`),
  );
  return guarded(button, async () => {
    try {
      await dismissRelease(release.id);
      known.delete(release.id);
      await refreshNow();
    } catch (error) {
      button.parentElement?.append(failure(/** @type {Error} */ (error).message));
    }
  });
}

/**
 * Redraws only the row showing a release, from a fresh drawing of the page.
 * @param {HTMLElement} root
 * @param {import("./dom.js").Child[]} drawing
 * @param {string} id
 */
export function redrawRelease(root, drawing, id) {
  const selector = `[data-release="${CSS.escape(id)}"]`;
  const next = h("div", null, drawing).querySelector(selector);
  const shown = root.querySelector(selector);
  if (next && shown instanceof HTMLElement) redraw(shown, [...next.childNodes]);
}
