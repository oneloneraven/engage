import {
  BLANK,
  betaBadge,
  emptyRow,
  figureLink,
  healthPill,
  inboxCounts,
  latestReleaseLink,
  panel,
  productCell,
  statTile,
  table,
} from "../components.js";
import { promoteControl } from "../promote.js";
import { failure, h, loading, replace } from "../dom.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";
import { agoText, changeText, formatCount, formatDay, formatToday, splitText, waitedFor } from "../format.js";
import { UNHEALTHY, loadHub, needRows, needsTable } from "../needs.js";
import { sparkline } from "../sparkline.js";

/** @param {import("../api.js").HealthSignal | undefined} health */
const healthCell = health =>
  h(
    "td",
    { class: "health-cell" },
    health ? healthPill(health) : h("span", { class: "muted" }, BLANK),
    health?.reason &&
      !UNHEALTHY.includes(health.status) &&
      h("div", { class: "cell-note cs-truncate", title: health.reason }, health.reason),
  );

/**
 * @param {string} hub
 * @param {import("../api.js").EngagementSignal[]} engagement
 */
const usageCells = (hub, engagement) => [
  h(
    "td",
    { class: "usage-cell" },
    engagement.length
      ? engagement.map(metric => {
          const change = changeText(metric.change);
          return h(
            "div",
            { class: "usage-line", "data-metric": metric.metric },
            figureLink(
              hub,
              metric,
              h("span", { class: "figure" }, metric.value === null ? "No data yet" : formatCount(metric.value)),
            ),
            change && h("span", { class: "change muted" }, ` ${change}`),
            h("div", { class: "cell-note cs-truncate", title: metric.label }, metric.label),
          );
        })
      : h("span", { class: "muted" }, "No usage figures yet."),
  ),
  h(
    "td",
    { class: "trend" },
    engagement.map(metric =>
      h(
        "div",
        { class: "usage-line" },
        sparkline(
          metric.series.map(point => point.value),
          metric.label,
        ),
      ),
    ),
  ),
];

/**
 * @param {string} hub
 * @param {import("../api.js").LatestRelease | null | undefined} latest
 */
const releaseCell = (hub, latest) =>
  h(
    "td",
    null,
    latest
      ? [latestReleaseLink(hub, latest), h("span", { class: "muted" }, `, ${formatDay(latest.at)}`)]
      : h("span", { class: "muted" }, BLANK),
  );

/**
 * A product's rows: one row for a product without parts; otherwise a heading row with its product-wide health, beta and
 * inbox, then a row per part with that part's own health, usage and latest release.
 * @param {Awaited<ReturnType<typeof loadHub>>["products"][number]} entry
 */
function productRows({ slug, product, needs }) {
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const inbox = `${hub}/inbox`;
  const signals = product.signals;
  const parts = signals?.parts ?? [];
  const beta = h("td", null, signals?.beta ? betaBadge(signals.beta) : h("span", { class: "muted" }, BLANK));
  if (!parts.length)
    return h(
      "tr",
      { "data-product": slug, "data-colour": product.colour ?? "" },
      productCell(product.name, hub, product.colour),
      healthCell(signals?.health),
      usageCells(hub, signals?.engagement ?? []),
      beta,
      releaseCell(hub, product.latestRelease),
      h("td", { class: "inbox-cell" }, inboxCounts(inbox, product)),
    );
  return [
    h(
      "tr",
      { class: "product-group", "data-product": slug, "data-colour": product.colour ?? "" },
      productCell(product.name, hub, product.colour),
      healthCell(signals?.health),
      h("td", { colspan: 2 }),
      beta,
      h("td"),
      h("td", { class: "inbox-cell" }, inboxCounts(inbox, product)),
    ),
    ...parts.map(part =>
      h(
        "tr",
        { class: "product-part", "data-product": slug, "data-part": part.id, "data-colour": product.colour ?? "" },
        h("td", { class: "part-cell" }, h("span", { class: "visually-hidden" }, `${product.name}: `), part.name),
        healthCell(part.health),
        usageCells(hub, part.engagement),
        h(
          "td",
          { class: "beta-cell" },
          part.beta ? betaBadge(part.beta) : h("span", { class: "muted" }, BLANK),
          promoteControl({ slug, hub, part, releases: needs.releases }),
        ),
        releaseCell(hub, part.latestRelease),
        h("td"),
      ),
    ),
  ];
}

/**
 * @param {import("../api.js").Counts} counts
 * @param {Awaited<ReturnType<typeof loadHub>>["products"]} products
 * @param {import("../api.js").FailingRepository[]} unowned
 * @param {number} total
 */
function statTiles(counts, products, unowned, total) {
  const waiting = products.flatMap(({ needs }) => needs.releases);
  const oldestRelease = waiting.map(release => release.createdAt).sort()[0];
  const released = counts.releasesWaiting ?? 0;
  const owed = counts.replyOwed ?? 0;
  const failing = counts.repositoriesFailing ?? 0;
  const connected = counts.guardianConnected !== false;
  const read = [
    counts.guardianStandard && `Standard ${counts.guardianStandard}`,
    counts.guardianRefreshedAt && `read ${agoText(counts.guardianRefreshedAt)}`,
  ].filter(Boolean);
  const split = splitText([
    ...products.map(({ product, count }) => ({ name: product.name, needs: count })),
    { name: "Repositories", needs: unowned.length },
  ]);
  const guardian = !connected ? "Not connected" : failing > 0 ? `${failing} failing` : "All passing";
  const guardianNote = !connected
    ? "Engage can't read its results yet"
    : read.length
      ? read.join(" · ")
      : "No results read yet";
  return h(
    "div",
    { class: "cs-stats" },
    statTile("Needs you", total, split, total > 0),
    statTile(
      "Releases waiting",
      released,
      released > 0 && oldestRelease ? `Oldest ${waitedFor(oldestRelease)}` : "None waiting",
    ),
    statTile(
      "Replies owed",
      owed,
      owed > 0 && counts.oldestReplyOwedAt ? `Oldest ${waitedFor(counts.oldestReplyOwedAt)}` : "None owed",
    ),
    statTile("Guardian", guardian, guardianNote),
  );
}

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
    const unowned = counts.noProductRepositoriesFailing ?? [];
    const total = products.reduce((sum, { count }) => sum + count, 0) + unowned.length;
    const needs = needRows(products, unowned);
    return [
      statTiles(counts, products, unowned, total),
      panel(
        "needs-title",
        "Needs you",
        needsTable(needs, {
          product: true,
          empty: "Nothing needs you. New feedback lands here and pings Discord.",
        }),
        { meta: "Most urgent first", rule: true },
      ),
      panel(
        "products-title",
        "Products",
        table(
          ["Product", "Health", "Usage, 30 days", "Trend", "Beta", "Latest release", "Inbox"].map(text => ({
            text,
          })),
          products.length
            ? products.flatMap(product => productRows(product))
            : emptyRow(7, "No products yet. Add one to the registry and it appears here."),
        ),
      ),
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
