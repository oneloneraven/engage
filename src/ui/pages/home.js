import {
  BLANK,
  betaBadge,
  emptyRow,
  figureLink,
  healthPill,
  inboxLinks,
  latestReleaseLink,
  panel,
  productCell,
  statTile,
  table,
} from "../components.js";
import { failure, h, loading, replace } from "../dom.js";
import { agoText, changeText, formatCount, formatDay, formatToday, splitText, waitedFor } from "../format.js";
import { UNHEALTHY, loadHub, needRows, needsTable } from "../needs.js";
import { sparkline } from "../sparkline.js";

/** @param {Awaited<ReturnType<typeof loadHub>>["products"][number]} entry */
function productRow({ slug, product }) {
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const inbox = `${hub}/inbox`;
  const signals = product.signals;
  const health = signals?.health;
  const engagement = signals?.engagement ?? [];
  const latest = product.latestRelease;
  return h(
    "tr",
    { "data-product": slug, "data-colour": product.colour ?? "" },
    productCell(product.name, hub, product.colour),
    h(
      "td",
      { class: "health-cell" },
      health ? healthPill(health) : h("span", { class: "muted" }, BLANK),
      health?.reason &&
        !UNHEALTHY.includes(health.status) &&
        h("div", { class: "cell-note cs-truncate", title: health.reason }, health.reason),
    ),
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
    h("td", null, signals?.beta ? betaBadge(signals.beta) : h("span", { class: "muted" }, BLANK)),
    h(
      "td",
      null,
      latest
        ? [latestReleaseLink(hub, latest), h("span", { class: "muted" }, `, ${formatDay(latest.at)}`)]
        : h("span", { class: "muted" }, BLANK),
    ),
    h("td", { class: "inbox-cell" }, inboxLinks(inbox, product)),
  );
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

  const header = () =>
    h(
      "div",
      { class: "cs-page-header" },
      h("h1", { class: "cs-title" }, "Home"),
      h("span", { class: "cs-context" }, formatToday(new Date())),
    );

  const draw = () =>
    loadHub()
      .then(({ counts, products }) => {
        if (!alive) return;
        const unowned = counts.noProductRepositoriesFailing ?? [];
        const total = products.reduce((sum, { count }) => sum + count, 0) + unowned.length;
        const needs = needRows(products, unowned);
        replace(
          root,
          header(),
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
              ["Product", "Health", "Active users, 30 days", "Trend", "Beta", "Latest release", "Inbox"].map(text => ({
                text,
              })),
              products.length
                ? products.map(productRow)
                : emptyRow(7, "No products yet. Add one to the registry and it appears here."),
            ),
          ),
        );
      })
      .catch(error => {
        if (alive) replace(root, header(), failure(error.message));
      });
  draw();

  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}
