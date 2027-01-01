import { h, link } from "./dom.js";
import { environmentName } from "./format.js";

export const BLANK = "–";
export const REPOSITORY_ICON = ["M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"];

/**
 * @typedef {import("./dom.js").Child} Child
 * @typedef {import("./format.js").Tone} Tone
 */

/**
 * A product's icon, or its colour swatch at the same size when it has none. Its name is always beside it.
 * @param {{ icon?: string | null, colour: string | null }} product
 * @param {16 | 32 | 36} size
 * @returns {HTMLElement}
 */
export const productIcon = ({ icon, colour }, size) =>
  icon
    ? h("img", { class: `cs-icon product-icon product-icon-${size}`, src: icon, alt: "" })
    : h("span", {
        class: `cs-swatch product-icon product-icon-${size}`,
        "data-colour": colour ?? "",
        "aria-hidden": "true",
      });

/**
 * A status as a word beside a dot.
 * @param {Tone} tone
 * @param {string} text
 * @param {Record<string, string>} [attributes]
 */
export const pill = (tone, text, attributes = {}) =>
  h(
    "span",
    { class: "cs-pill", ...attributes },
    h("span", { class: `cs-dot${tone ? ` cs-dot-${tone}` : ""}`, "aria-hidden": "true" }),
    text,
  );

/**
 * @param {string} label
 * @param {string | number} value
 * @param {string} note
 * @param {boolean} [attention]
 */
export const statTile = (label, value, note, attention = false) =>
  h(
    "div",
    { class: `cs-stat${attention ? " cs-attention" : ""}` },
    h("span", { class: "cs-stat-label" }, label),
    h("span", { class: "cs-stat-value" }, String(value)),
    h("span", { class: "cs-stat-note" }, note),
  );

/**
 * A titled panel around a table or other content.
 * @param {string} id the heading's id, which names the panel
 * @param {Child} title
 * @param {Child | Child[]} body
 * @param {{ meta?: string | null, scroll?: boolean, focusable?: boolean }} [options] `scroll` lets a wide table scroll inside the panel, and `focusable` lets a script move focus to the heading
 */
export const panel = (id, title, body, { meta = null, scroll = true, focusable = false } = {}) =>
  h(
    "section",
    { class: "cs-panel", "aria-labelledby": id },
    h(
      "div",
      { class: "cs-panel-header" },
      h("h2", { class: "cs-heading", id, tabindex: focusable ? "-1" : null }, title),
      meta && h("span", { class: "cs-panel-meta" }, meta),
    ),
    scroll ? h("div", { class: "cs-scroll" }, body) : body,
  );

/**
 * @param {{ text: string, class?: string }[]} columns
 * @param {Child | Child[]} body the rows
 * @param {string} [className]
 */
export const table = (columns, body, className = "") =>
  h(
    "table",
    { class: `cs-table${className ? ` ${className}` : ""}` },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        columns.map(column => h("th", { scope: "col", class: column.class }, column.text)),
      ),
    ),
    h("tbody", null, body),
  );

/**
 * A table whose rows become blocks on a phone, each cell under its column's name. The first cell names the row, and
 * buttons speak for themselves, so neither has one.
 * @param {{ text: string, class?: string }[]} columns
 * @param {HTMLElement | HTMLElement[]} rows
 * @param {string} [className]
 */
export function stackedTable(columns, rows, className = "") {
  for (const row of [rows].flat()) {
    if (row.dataset.kind === "empty") continue;
    [...row.children].forEach((cell, n) => {
      if (n > 0 && columns[n].class !== "cs-actions") cell.setAttribute("data-label", columns[n].text);
    });
  }
  return table(columns, rows, `stack${className ? ` ${className}` : ""}`);
}

/**
 * @param {number} columns
 * @param {string} text
 */
export const emptyRow = (columns, text) =>
  h("tr", { "data-kind": "empty" }, h("td", { class: "quiet", colspan: columns }, text));

/**
 * A small button-styled link for a table row.
 * @param {string} href
 * @param {string} label
 * @param {string} [about] read out after the label, to tell identical buttons apart
 * @param {string} [extra]
 */
export const action = (href, label, about, extra = "") =>
  h(
    "a",
    { class: `cs-button cs-small${extra}`, href, "data-link": "" },
    label,
    about && h("span", { class: "visually-hidden" }, ` ${about}`),
  );

/**
 * A usage figure leading to its details: Engage's own breakdown, or the source's page in a new tab, or nowhere.
 * @param {string} hub the product's hub path
 * @param {import("./api.js").EngagementSignal} metric
 * @param {Child} content
 */
export const figureLink = (hub, metric, content) => {
  if (metric.breakdown)
    return h(
      "a",
      { class: "figure-link", href: `${hub}/usage/${encodeURIComponent(metric.metric)}`, "data-link": "" },
      content,
      h("span", { class: "visually-hidden" }, `: ${metric.label}, by detail`),
    );
  if (metric.link)
    return h(
      "a",
      { class: "figure-link", href: metric.link, target: "_blank", rel: "noopener noreferrer" },
      content,
      h("span", { class: "visually-hidden" }, `: ${metric.label}, in Cloudflare Web Analytics (opens in a new tab)`),
    );
  return content;
};

/** @param {import("./api.js").BetaSignal} beta */
export const betaVersion = beta =>
  h("span", { class: `cell-text beta-version${beta.amber ? " amber" : ""}` }, beta.version);

/**
 * A version leading to the product's Releases, where it can be promoted.
 * @param {string} hub the product's hub path
 * @param {Child} version
 */
export const releasesLink = (hub, version) =>
  link(`${hub}/releases`, version, h("span", { class: "visually-hidden" }, ", in Releases"));

/**
 * @param {string} hub the product's hub path
 * @param {import("./api.js").LatestRelease} latest
 */
export const latestReleaseLink = (hub, latest) =>
  link(
    `${hub}/releases/${encodeURIComponent(latest.id)}`,
    `${latest.ref ?? latest.sha.slice(0, 7)} to ${environmentName(latest.environment)}`,
  );

/**
 * A product's inbox by status, each count linking to the inbox filtered to it.
 * @param {string} inbox the product's inbox path
 * @param {{ new: number, open: number, replyOwed?: number }} counts
 */
export const inboxCounts = (inbox, counts) =>
  h(
    "ul",
    { class: "inbox-counts" },
    [
      ["new", counts.new, "new"],
      ["open", counts.open, "open"],
      ["reply-owed", counts.replyOwed ?? 0, "reply owed"],
    ].map(([state, count, label]) =>
      h(
        "li",
        { "data-state": state, class: state === "reply-owed" && Number(count) > 0 ? "cs-attention" : null },
        h(
          "a",
          { href: `${inbox}?state=${state}` },
          h("span", { class: "inbox-count" }, String(count)),
          h("span", { class: "inbox-count-label" }, ` ${label}`),
        ),
      ),
    ),
  );

/**
 * A term and its description for a `cs-kv` list.
 * @param {string} label
 * @param {...Child | Child[]} value
 */
export const fact = (label, ...value) => [h("dt", null, label), h("dd", null, ...value)];
