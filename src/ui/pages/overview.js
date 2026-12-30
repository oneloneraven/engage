import { BLANK, betaVersion, fact, figureLink, inboxCounts, latestReleaseLink, panel } from "../components.js";
import { h } from "../dom.js";
import { promoteControl } from "../promote.js";
import { alphaText } from "../promotions.js";
import { agoText, aheadText, formatCount, formatDay, todayText, usageChange } from "../format.js";
import { needRows, needsTable } from "../needs.js";
import { healthDetail, healthMark, setUpReleases } from "../part-status.js";
import { sparkline } from "../sparkline.js";

/**
 * @typedef {Awaited<ReturnType<typeof import("../needs.js").loadHub>>["products"][number]} Entry
 * @typedef {import("../api.js").PartSignal} PartSignal
 * @typedef {import("../dom.js").Child} Child
 */

/**
 * @param {string} hub
 * @param {import("../api.js").EngagementSignal} engagement
 */
function usage(hub, engagement) {
  const change = usageChange(engagement.change);
  return h(
    "div",
    { class: "usage-figure", "data-metric": engagement.metric },
    h(
      "span",
      null,
      figureLink(
        hub,
        engagement,
        h("span", { class: "figure" }, engagement.value === null ? "No data yet" : formatCount(engagement.value)),
      ),
      change && h("span", { class: "change muted" }, ` ${change}`),
    ),
    h("span", { class: "muted" }, engagement.label),
    engagement.value !== null && h("span", { class: "muted figure-today" }, todayText(engagement)),
    sparkline(
      engagement.series.map(point => point.value),
      engagement.label,
    ),
  );
}

/** A value, then a line of detail for each thing to say about it. @param {Child[]} value @param {...Child} details */
const stacked = (value, ...details) => [
  h("div", { class: "version-line" }, value),
  ...details.filter(Boolean).map(detail => h("div", { class: "version-detail" }, detail)),
];

/** @param {string} text */
const muted = text => h("span", { class: "muted" }, text);

/**
 * The newest version that isn't out to everyone and what can be done with it, how far ahead it is, and which version
 * the Alpha's testers have, as that's a pre-release too.
 * @param {Entry} entry
 * @param {string} hub
 * @param {PartSignal} part
 */
function preRelease({ slug, needs }, hub, part) {
  const { alpha, beta } = part;
  const promotion = promoteControl({ slug, hub, part, releases: needs.releases });
  return stacked(
    [beta ? betaVersion(beta) : muted("None"), promotion?.action],
    promotion?.note,
    beta && aheadText(beta),
    alpha && `Alpha: ${alphaText(alpha)}`,
  );
}

/**
 * How one part of a product is doing: its usage, its health and its versions.
 * @param {Entry} entry
 * @param {string} hub
 * @param {PartSignal} part
 */
function partPanel(entry, hub, part) {
  const { production, beta, alpha, latestRelease: latest } = part;
  return panel(
    `part-${part.id}`,
    part.name,
    h(
      "dl",
      { class: "cs-kv doing" },
      fact(
        "Usage",
        part.engagement.length
          ? h(
              "div",
              { class: "usage-figures" },
              part.engagement.map(metric => usage(hub, metric)),
            )
          : muted(part.internal ? "Internal tool" : "No usage figures yet."),
      ),
      fact("Health", ...stacked(healthMark(part), healthDetail(part))),
      fact(
        "Production",
        ...(production
          ? stacked([production.version], `Released ${agoText(production.since)}`)
          : stacked([muted("Not tracked")], setUpReleases(part))),
      ),
      (production || beta || alpha) && fact("Pre-release", ...preRelease(entry, hub, part)),
      fact(
        "Latest release",
        latest
          ? h("div", { class: "version-line" }, latestReleaseLink(hub, latest), muted(formatDay(latest.at)))
          : muted(BLANK),
      ),
    ),
    { scroll: false },
  );
}

/**
 * A product's overview: what needs you here as a table, its inbox, then a section for each of its parts.
 * @param {Entry} entry
 * @param {string | undefined} guardian Guardian's address
 */
export function overview(entry, guardian) {
  const { slug, product } = entry;
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const parts = product.signals?.parts ?? [];
  return [
    panel("needs-title", "Needs you", needsTable(needRows([entry], [], guardian), "Nothing needs you here."), {
      rule: true,
    }),
    panel("inbox-title", "Inbox", h("div", { class: "inbox-card" }, inboxCounts(`${hub}/inbox`, product)), {
      scroll: false,
    }),
    ...parts.map(part => partPanel(entry, hub, part)),
  ];
}
