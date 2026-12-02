import { getProduct } from "../api.js";
import { fact, panel, pill, table } from "../components.js";
import { failure, h, loading, replace, setupState } from "../dom.js";
import { changeText, formatCount, formatTime, monitorTone, monitorWord } from "../format.js";
import { sparkline } from "../sparkline.js";

/**
 * @typedef {{ slug: string, name: string, route: string }} PageProduct
 * @typedef {(body: HTMLElement, detail: import("../api.js").ProductDetail) => void} Draw
 */

/**
 * A hub page drawn from the product's detail, fetched once.
 * @param {HTMLElement} container
 * @param {PageProduct} product
 * @param {string} title
 * @param {Draw} draw
 * @returns {import("../router.js").Page}
 */
function detailPage(container, product, title, draw) {
  document.title = `${title} – ${product.name} – Engage`;
  const body = h("div", { class: "signal-page" }, loading());
  container.append(body);
  let alive = true;
  getProduct(product.route)
    .then(detail => {
      if (alive) draw(body, detail);
    })
    .catch(error => {
      if (alive) replace(body, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * Each of a product's monitors with its status, under the product's health.
 * @param {HTMLElement} container
 * @param {{ product: PageProduct }} options
 */
export const healthPage = (container, { product }) =>
  detailPage(container, product, "Health", (body, { health }) => {
    if (health.monitors.length === 0) {
      replace(
        body,
        setupState(
          `Each of ${product.name}'s monitors with its status, and why it's not healthy when it isn't.`,
          "No monitors yet.",
          "health",
          "health-and-engagement.md#1-health-from-better-stack",
        ),
      );
      return;
    }
    replace(
      body,
      (health.reason || health.checkedAt) &&
        panel(
          "status-title",
          "Status",
          h(
            "dl",
            { class: "cs-kv" },
            health.reason && fact("Why", health.reason),
            health.checkedAt &&
              fact("Checked", h("time", { datetime: health.checkedAt }, formatTime(health.checkedAt))),
          ),
          { scroll: false },
        ),
      panel(
        "monitors-title",
        "Monitors",
        table(
          [{ text: "Monitor" }, { text: "Status" }, { text: "Action", class: "cs-actions" }],
          health.monitors.map(monitor =>
            h(
              "tr",
              { "data-status": monitor.status },
              h("td", { class: "monitor-name" }, monitor.name),
              h(
                "td",
                null,
                pill(monitorTone(monitor.status), monitorWord(monitor.status), { class: "cs-pill monitor-status" }),
              ),
              h(
                "td",
                { class: "cs-actions" },
                h(
                  "a",
                  {
                    class: "cs-button cs-small",
                    href: monitor.url,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  },
                  "Open in Better Stack",
                  h("span", { class: "visually-hidden" }, ` for ${monitor.name}`),
                ),
              ),
            ),
          ),
          "monitors",
        ),
      ),
    );
  });

/**
 * One figure as a card: its value, how it changed, and 90 days of its line.
 * @param {import("../api.js").EngagementSignal} metric
 */
function usageCard(metric) {
  const change = changeText(metric.change);
  return h(
    "div",
    { class: "cs-stat" },
    h("span", { class: "cs-stat-label" }, metric.label),
    h("span", { class: "cs-stat-value" }, metric.value === null ? "No data yet" : formatCount(metric.value)),
    change && h("span", { class: "cs-stat-note change" }, change),
    sparkline(
      metric.series.map(point => point.value),
      metric.label,
    ),
    h("span", { class: "cs-stat-note series-span" }, "The line shows each day of the last 90."),
  );
}

/**
 * Each of a product's usage figures with 90 days of its line.
 * @param {HTMLElement} container
 * @param {{ product: PageProduct }} options
 */
export const usagePage = (container, { product }) =>
  detailPage(container, product, "Usage", (body, { usage }) => {
    if (usage.length === 0) {
      replace(
        body,
        setupState(
          `How many people use ${product.name}, each figure with its last 90 days.`,
          "No usage source yet.",
          "engagement",
          "health-and-engagement.md",
        ),
      );
      return;
    }
    replace(body, h("div", { class: "cs-stats usage" }, usage.map(usageCard)));
  });
