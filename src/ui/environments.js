import { BLANK, betaVersion, panel, stackedTable } from "./components.js";
import { h } from "./dom.js";
import { agoText, aheadText, waitedFor } from "./format.js";
import { setUpReleases } from "./part-status.js";
import { promoteControl } from "./promote.js";
import { settle } from "./promotions-started.js";
import { alphaText } from "./promotions.js";
import { latest, progressOf, progressSteps, releaseRow } from "./release-progress.js";

/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {import("./api.js").Release} Release
 * @typedef {{ product: { slug: string }, base: string, parts: PartSignal[], active: Release[], open: string | null }} Environments
 * @typedef {import("./dom.js").Child} Child
 * @typedef {{ name: string, part: PartSignal | null, release: Release | null }} Row
 */

const INFRASTRUCTURE = "infra";

/** @param {PartSignal} part @param {Release} release */
const isOf = (part, release) => part.repos.some(repo => repo.toLowerCase() === release.repo.toLowerCase());

/** What needs deciding comes first, then what's moving, then what has just gone out. @param {Release} release */
function urgency(release) {
  if (latest(release).state === "pending") return 0;
  return progressOf(release) === "live" ? 2 : 1;
}

/**
 * A row for each part with its most pressing release, then a row for every release left over: infrastructure, a second
 * one for a part, or one that belongs to none. Nothing waiting is ever without a row.
 * @param {PartSignal[]} parts
 * @param {Release[]} active
 * @returns {Row[]}
 */
export function environmentRows(parts, active) {
  const left = [...active].sort((a, b) => urgency(a) - urgency(b) || a.createdAt.localeCompare(b.createdAt));
  /** @type {Row[]} */
  const rows = parts.map(part => {
    const at = left.findIndex(release => release.environment !== INFRASTRUCTURE && isOf(part, release));
    return { name: part.name, part, release: at === -1 ? null : left.splice(at, 1)[0] };
  });
  for (const release of left) {
    const part = parts.find(candidate => isOf(candidate, release));
    const isInfrastructure = release.environment === INFRASTRUCTURE;
    const owner = part?.name ?? release.repo;
    rows.push({ name: isInfrastructure ? `Infrastructure · ${owner}` : owner, part: null, release });
  }
  return rows;
}

/** A value over its detail, which wraps rather than being cut short. @param {Child} value @param {Child} detail */
const lines = (value, detail) =>
  h("div", { class: "environment" }, h("div", null, value), detail && h("div", { class: "muted" }, detail));

/** @param {string} text */
const muted = text => h("span", { class: "muted" }, text);

/** @param {PartSignal} part */
const production = part =>
  part.production
    ? lines(part.production.version, `Released ${agoText(part.production.since)}`)
    : lines(muted("Not tracked"), setUpReleases(part));

/** @param {PartSignal} part */
const next = ({ beta, production }) =>
  beta
    ? lines(betaVersion(beta), aheadText(beta))
    : lines(muted("None"), production ? "Production is the latest" : null);

/**
 * The release going to a part, or to no part, and how far it has got.
 * @param {string} base
 * @param {Release} release
 * @param {boolean} isOpen
 */
function nextRelease(base, release, isOpen) {
  const { title, detail } = releaseRow(release);
  const isWaiting = latest(release).state === "pending" && progressOf(release) === "waiting";
  return lines(
    h(
      "a",
      {
        href: `${base}/${encodeURIComponent(release.id)}`,
        "data-link": "",
        "aria-current": isOpen && "true",
      },
      title,
    ),
    isWaiting ? `Waiting ${waitedFor(release.createdAt)}` : detail,
  );
}

/**
 * What's in each of a product's environments, what's next, and what can be done about it. `open` is the release shown
 * beside it.
 * @param {Environments} options
 */
export function environments({ product: { slug }, base, parts, active, open }) {
  const hasAlpha = parts.some(part => part.alpha);
  const columns = [
    { text: "Part" },
    { text: "Production" },
    ...(hasAlpha ? [{ text: "Alpha" }] : []),
    { text: "Next" },
    { text: "Action", class: "cs-actions" },
  ];
  settle(active);
  const rows = environmentRows(parts, active).map(({ name, part, release }) => {
    const progress = release && progressOf(release);
    const promotion = part && promoteControl({ slug, part, releases: active });
    const note = !release && !part?.beta && promotion?.note;
    const starting = promotion?.starting;
    const id = part && `environment-${part.id}`;
    const focusable = Boolean(id) && (Boolean(starting) || document.activeElement?.id === id);
    return h(
      "tr",
      { "data-part": part?.id, "data-release": release?.id, id, tabindex: focusable && "-1" },
      h("th", { scope: "row" }, name),
      h("td", null, part ? production(part) : BLANK),
      hasAlpha && h("td", { class: "alpha-testers" }, part?.alpha ? alphaText(part.alpha) : BLANK),
      h(
        "td",
        { class: "next" },
        release && (progress !== "live" || !part)
          ? [nextRelease(base, release, release.id === open), starting]
          : [starting ?? (part && next(part)), note, release && progressSteps(release)],
      ),
      h(
        "td",
        { class: "cs-actions" },
        h("span", { class: "row-actions" }, release && releaseRow(release).actions, promotion?.action),
      ),
    );
  });
  return panel("environments-title", "What's in each environment", stackedTable(columns, rows, "environments"));
}
