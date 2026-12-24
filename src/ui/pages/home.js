import { cell, emptyRow, figureLink, panel, productIcon } from "../components.js";
import { failure, h, link, loading, replace, runbookLink } from "../dom.js";
import {
  agoText,
  formatToday,
  healthTone,
  healthWord,
  leadText,
  requestText,
  todayText,
  usageChange,
  usageText,
  waitedFor,
} from "../format.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";
import { loadHub, needRows } from "../needs.js";
import { alphaControl, promoteControl } from "../promote.js";

const HEALTH_RUNBOOK = "health-and-engagement.md#1-health-from-better-stack";
const USAGE_RUNBOOK = "health-and-engagement.md";
const RELEASE_RUNBOOK = "release-gate.md";

/**
 * @typedef {Awaited<ReturnType<typeof loadHub>>["products"][number]} Entry
 * @typedef {import("../api.js").PartSignal} PartSignal
 */

/** @param {Entry} entry */
const hubOf = ({ slug, product }) => `/${encodeURIComponent(product.route ?? slug)}`;

/**
 * @param {string} runbook
 * @param {string} what read out after "Set up", to tell the links apart
 */
const setUp = (runbook, what) => runbookLink(runbook, "Set up", h("span", { class: "visually-hidden" }, ` ${what}`));

/**
 * A table whose header names its columns, for screen readers and wide screens alike.
 * @param {string} name
 * @param {string[]} columns
 * @param {import("../dom.js").Child[]} bodies
 */
const homeTable = (name, columns, bodies) =>
  h(
    "table",
    { class: `cs-table home-table ${name}` },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        columns.map(column => h("th", { scope: "col" }, column)),
      ),
    ),
    bodies,
  );

/** @param {import("../needs.js").NeedRow[]} rows */
function needsList(rows) {
  return homeTable(
    "needs",
    ["Who", "What", "Actions"],
    [
      h(
        "tbody",
        null,
        rows.length
          ? rows.map(row =>
              h(
                "tr",
                { "data-kind": row.kind, "data-product": row.slug },
                h(
                  "td",
                  { class: "who" },
                  h("div", { class: "named" }, productIcon(row.product, 24), cell("Who", row.who, row.since)),
                ),
                h("td", { class: "what" }, cell("What", row.what, row.detail)),
                h("td", { class: "cs-actions" }, h("span", { class: "row-actions" }, row.actions)),
              ),
            )
          : emptyRow(3, "Nothing needs you"),
      ),
    ],
  );
}

/** @param {Entry[]} entries */
function inboxTable(entries) {
  const rows = entries
    .filter(({ product }) => product.hasInbox)
    .map(entry => {
      const { slug, product } = entry;
      const inbox = `${hubOf(entry)}/inbox`;
      const count = (/** @type {string} */ label, /** @type {string} */ state, /** @type {number} */ value) => {
        const tone = value === 0 ? " zero" : state === "reply-owed" ? " owed" : "";
        const href = `${inbox}?state=${state}`;
        return h(
          "td",
          { class: "cs-num" },
          h(
            "div",
            { class: "cell", "data-label": label },
            h(
              "a",
              { class: `inbox-number${tone}`, href, "data-link": "" },
              String(value),
              h("span", { class: "visually-hidden" }, ` ${label.toLowerCase()} for ${product.name}`),
            ),
          ),
        );
      };
      const time = (/** @type {string} */ label, /** @type {string} */ text, /** @type {boolean} */ none) =>
        h("div", { class: `cell${none ? " cell-muted" : ""}`, "data-label": label }, text);
      const owed = product.oldestReplyOwedAt;
      const latest = product.latestMessageAt;
      return h(
        "tr",
        { "data-product": slug },
        h(
          "th",
          { scope: "row" },
          h("div", { class: "named" }, productIcon(product, 20), link(hubOf(entry), product.name)),
        ),
        count("New", "new", product.new),
        count("Open", "open", product.open),
        count("Reply owed", "reply-owed", product.replyOwed),
        h("td", { class: "owed-since" }, time("Oldest reply owed", owed ? agoText(owed) : "—", !owed)),
        h("td", { class: "latest" }, time("Latest message", latest ? agoText(latest) : "None yet", true)),
      );
    });
  return homeTable(
    "inbox",
    ["Product", "New", "Open", "Reply owed", "Oldest reply owed", "Latest message"],
    [h("tbody", null, rows.length ? rows : emptyRow(6, "No product takes feedback or email yet."))],
  );
}

/** @param {PartSignal} part */
function productionCell({ production, name }) {
  return production
    ? cell("Production", production.version, `Released ${agoText(production.since)}`)
    : cell("Production", "Not tracked", setUp(RELEASE_RUNBOOK, `releases for ${name}`), { muted: true });
}

/**
 * @param {Entry} entry
 * @param {PartSignal} part
 */
function betaCell(entry, part) {
  const { beta, production } = part;
  const options = { slug: entry.slug, hub: hubOf(entry), part, releases: entry.needs.releases };
  const alpha = alphaControl(options);
  // Needs you, above, already links to the waiting release.
  alpha?.querySelector("a[data-link]")?.remove();
  /** @param {HTMLElement} built */
  const withAlpha = built => {
    if (alpha) built.append(h("div", { class: "cell-primary" }, alpha));
    return built;
  };
  if (!beta) return withAlpha(cell("Beta", "No beta", production ? "Production is the latest" : null, { muted: true }));
  const control = promoteControl(options);
  const view = control?.querySelector("a[data-link]");
  view?.remove();
  return withAlpha(
    cell(
      "Beta",
      [h("span", { class: `cell-text beta-version${beta.amber ? " amber" : ""}` }, beta.version), control],
      [
        view,
        h("span", { class: "cell-text" }, beta.production ? leadText(beta) : `First seen ${waitedFor(beta.since)} ago`),
      ],
    ),
  );
}

/** @param {PartSignal} part */
function healthCell({ health, requests, name }) {
  const unmonitored = health.status === "unmonitored";
  const tone = healthTone(health.status);
  const word = [
    h("span", { class: `cs-dot${tone ? ` cs-dot-${tone}` : ""}`, "aria-hidden": "true" }),
    h("span", { class: "cell-text" }, healthWord(health.status)),
  ];
  const detail = () => {
    if (health.status !== "healthy" && health.reason) return health.reason;
    if (requests) return requestText(requests) || "No data yet";
    if (unmonitored) return setUp(HEALTH_RUNBOOK, `monitoring for ${name}`);
    return health.checkedAt ? `Checked ${agoText(health.checkedAt)}` : "Not checked yet";
  };
  return cell("Health", word, detail(), { muted: unmonitored, indent: true });
}

/**
 * @param {string} hub
 * @param {PartSignal} part
 */
function usageCell(hub, { internal, engagement, name }) {
  const label = "Usage, last 30 days";
  if (internal) return cell(label, "Internal tool", null, { muted: true });
  const [metric] = engagement;
  if (!metric) return cell(label, "No data yet", setUp(USAGE_RUNBOOK, `usage for ${name}`), { muted: true });
  if (metric.value === null) return cell(label, "No data yet", null, { muted: true });
  const figure = h("span", { class: "cell-text figure" }, usageText(metric.metric, metric.value));
  const up = (metric.change ?? 0) > 0;
  const change = usageChange(metric.change);
  return cell(
    label,
    [figureLink(hub, metric, figure), h("span", { class: "cell-text figure-today" }, todayText(metric))],
    change && h("span", { class: `cell-text${metric.change ? (up ? " up" : " down") : ""}` }, change),
  );
}

/**
 * A product's header row, then a row per part.
 * @param {Entry} entry
 */
function productRows(entry) {
  const { slug, product } = entry;
  const hub = hubOf(entry);
  const parts = product.signals?.parts ?? [];
  return h(
    "tbody",
    null,
    h(
      "tr",
      { class: "product-group", "data-product": slug },
      h(
        "th",
        { scope: "rowgroup", colspan: 5 },
        h("div", { class: "named" }, productIcon(product, 24), link(hub, product.name)),
      ),
    ),
    parts.length
      ? parts.map(part =>
          h(
            "tr",
            { class: "product-part", "data-product": slug, "data-part": part.id },
            h(
              "th",
              { scope: "row", class: "part-name" },
              h("div", { class: "cell", title: part.name }, h("span", { class: "cell-text" }, part.name)),
            ),
            h("td", null, productionCell(part)),
            h("td", null, betaCell(entry, part)),
            h("td", null, healthCell(part)),
            h("td", null, usageCell(hub, part)),
          ),
        )
      : h(
          "tr",
          { "data-product": slug, "data-kind": "empty" },
          h("td", { class: "quiet", colspan: 5 }, "No parts registered"),
        ),
  );
}

/** @param {Entry[]} entries */
const productsTable = entries =>
  homeTable(
    "products",
    ["Product", "Production", "Beta", "Health", "Usage, last 30 days"],
    entries.length
      ? entries.map(productRows)
      : [h("tbody", null, emptyRow(5, "No products yet. Add one to the registry and it appears here."))],
  );

/**
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function homePage(container) {
  document.title = "Home – Engage";
  const root = h("div", { class: "home" }, loading());
  container.append(root);
  let alive = true;

  const today = h("span", { class: "cs-context" }, formatToday(new Date()));
  const header = h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Home"), today);
  const body = h("div", { class: "home-body" });
  let shown = false;

  /** @param {Awaited<ReturnType<typeof loadHub>>} hub */
  function content({ counts, products }) {
    const needs = needRows(products, counts.noProductRepositoriesFailing ?? []);
    const section = (
      /** @type {string} */ id,
      /** @type {string} */ title,
      /** @type {string} */ meta,
      /** @type {HTMLElement} */ content,
      rule = false,
    ) => panel(`${id}-title`, title, content, { meta, rule, scroll: false });
    return [
      section("needs", "Needs you", "Releases, repositories and health · most urgent first", needsList(needs), true),
      section("inbox", "Inbox", "Feedback and email, per product", inboxTable(products)),
      section("products", "Products", "What's live where, and how it's running", productsTable(products)),
    ];
  }

  async function load() {
    const hub = await loadHub();
    if (!alive) return;
    today.textContent = formatToday(new Date());
    redraw(body, content(hub));
    if (!shown) {
      shown = true;
      markUpdated();
      const stamp = updatedStamp();
      stamp.hidden = false;
      header.append(stamp);
      replace(root, header, body);
    }
  }

  load().catch(error => {
    if (alive) replace(root, header, failure(error.message));
  });
  const stop = onRefresh(load);

  return {
    update() {},
    destroy() {
      alive = false;
      stop();
    },
  };
}
