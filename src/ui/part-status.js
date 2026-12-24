import { h, runbookLink } from "./dom.js";
import { agoText, healthTone, healthWord, requestText } from "./format.js";

/** @typedef {import("./api.js").PartSignal} PartSignal */

const HEALTH_RUNBOOK = "health-and-engagement.md#1-health-from-better-stack";
const USAGE_RUNBOOK = "health-and-engagement.md";
const RELEASE_RUNBOOK = "release-gate.md";

/**
 * @param {string} runbook
 * @param {string} what read out after "Set up", to tell the links apart
 */
const setUp = (runbook, what) => runbookLink(runbook, "Set up", h("span", { class: "visually-hidden" }, ` ${what}`));

/** @param {PartSignal} part */
export const setUpReleases = ({ name }) => setUp(RELEASE_RUNBOOK, `releases for ${name}`);

/** @param {PartSignal} part */
export const setUpUsage = ({ name }) => setUp(USAGE_RUNBOOK, `usage for ${name}`);

/** A part's health as a dot and a word. @param {PartSignal} part */
export function healthMark({ health }) {
  const tone = healthTone(health.status);
  return [
    h("span", { class: `cs-dot${tone ? ` cs-dot-${tone}` : ""}`, "aria-hidden": "true" }),
    h("span", { class: "cell-text" }, healthWord(health.status)),
  ];
}

/** Why a part isn't healthy, or its request figures, or when it was last checked. @param {PartSignal} part */
export function healthDetail({ health, requests, name }) {
  if (health.status !== "healthy" && health.reason) return health.reason;
  if (requests) return requestText(requests) || "No data yet";
  if (health.status === "unmonitored") return setUp(HEALTH_RUNBOOK, `monitoring for ${name}`);
  return health.checkedAt ? `Checked ${agoText(health.checkedAt)}` : "Not checked yet";
}
