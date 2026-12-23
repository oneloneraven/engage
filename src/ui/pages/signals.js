import { getBreakdown, getProduct } from "../api.js";
import { emptyRow, fact, figureLink, panel, pill, table } from "../components.js";
import { failure, h, link, loading, replace, setupState } from "../dom.js";
import { onRefresh, redraw, updatedStamp } from "../live.js";
import {
  formatCount,
  formatDay,
  formatTime,
  monitorTone,
  monitorWord,
  planAmount,
  planLabel,
  planShare,
  todayText,
  usageChange,
} from "../format.js";
import { sparkline } from "../sparkline.js";

/**
 * @typedef {{ slug: string, name: string, route: string }} PageProduct
 * @typedef {(detail: import("../api.js").ProductDetail) => (import("../dom.js").Child | import("../dom.js").Child[])[]} Draw
 */

/**
 * A hub page drawn from the product's detail, which a refresh redraws when it changed.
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
  const load = async () => {
    const detail = await getProduct(product.route);
    if (alive) redraw(body, draw(detail));
  };
  load().catch(error => {
    if (alive) replace(body, failure(error.message));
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

/**
 * Each of a product's monitors with its status, under the product's health.
 * @param {HTMLElement} container
 * @param {{ product: PageProduct }} options
 */
export const healthPage = (container, { product }) =>
  detailPage(container, product, "Health", ({ health, requests, plan, links }) => {
    if (health.monitors.length === 0 && requests.length === 0) {
      return [
        setupState(
          `Each of ${product.name}'s monitors with its status, and why it's not healthy when it isn't.`,
          "No monitors yet.",
          "health",
          "health-and-engagement.md#1-health-from-better-stack",
        ),
      ];
    }
    return [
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
      health.monitors.length > 0 &&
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
      requests.length > 0 &&
        links.dashboard &&
        h(
          "p",
          { class: "health-dashboard" },
          h(
            "a",
            { class: "cs-button cs-small", href: links.dashboard, target: "_blank", rel: "noopener noreferrer" },
            "Open the dashboard in Cloudflare",
            h("span", { class: "visually-hidden" }, " (opens in a new tab)"),
          ),
        ),
      requests.length > 0
        ? requests.flatMap((worker, n) => [
            worker.users && usersPanel(worker, worker.users, n),
            trafficPanel(worker, n, links),
          ])
        : panel(
            "requests-title",
            "Requests",
            h(
              "p",
              { class: "muted panel-body" },
              "Server errors and response times aren't measured for this product yet.",
            ),
            { scroll: false },
          ),
      plan && planPanel(plan),
    ];
  });

/**
 * A product's Workers and D1 usage beside the whole account's, because the plan's allowance is shared.
 * @param {NonNullable<import("../api.js").ProductDetail["plan"]>} plan
 */
const planPanel = ({ readAt, rows }) =>
  panel(
    "plan-title",
    "Cloudflare usage",
    [
      table(
        [
          { text: "Last 30 days" },
          { text: "Limit used", class: "cs-num" },
          { text: "This product", class: "cs-num" },
          { text: "Whole account", class: "cs-num" },
          { text: "Included a month", class: "cs-num" },
        ],
        rows.map(({ metric, product, account, included }) =>
          h(
            "tr",
            { "data-metric": metric },
            h("th", { scope: "row" }, planLabel(metric)),
            h("td", { class: "cs-num" }, planShare(account, included)),
            h("td", { class: "cs-num" }, planAmount(metric, product)),
            h("td", { class: "cs-num" }, planAmount(metric, account)),
            h("td", { class: "cs-num" }, planAmount(metric, included)),
          ),
        ),
        "plan-usage",
      ),
      h(
        "p",
        { class: "muted plan-note" },
        "Limit used is the whole account's share. Storage is the size now. Email's limits can't be read here: ",
        h(
          "a",
          {
            href: "https://dash.cloudflare.com/?to=/:account/limits-usage",
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "see limits in Cloudflare",
          h("span", { class: "visually-hidden" }, " (opens in a new tab)"),
        ),
        ".",
      ),
    ],
    { meta: `Read ${formatTime(readAt)}` },
  );

const PERCENT = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 2 });

/**
 * @param {string} label
 * @param {string} value
 * @param {string} note
 * @param {number[]} line
 * @param {string | null | undefined} href where the figure's detail is in Cloudflare
 */
const requestCard = (label, value, note, line, href) =>
  h(
    "div",
    { class: "cs-stat" },
    h("span", { class: "cs-stat-label" }, label),
    href
      ? h(
          "a",
          { class: "figure-link", href, target: "_blank", rel: "noopener noreferrer" },
          h("span", { class: "cs-stat-value" }, value),
          h("span", { class: "visually-hidden" }, `: ${label}, by detail in Cloudflare (opens in a new tab)`),
        )
      : h("span", { class: "cs-stat-value" }, value),
    h("span", { class: "cs-stat-note" }, note),
    sparkline(line, label),
  );

/**
 * Four cards of production requests: the last 30 days' count, availability and 5xx rate, and the latest p95, each with
 * 90 days of its line.
 * @param {import("../api.js").RequestFigures} figures
 * @param {string} counted what the count takes in
 * @param {import("../api.js").ProductDetail["links"] | null} links
 */
function requestCards({ requests, availability, errorRate, p95Ms, p95Day, series }, counted, links) {
  const known = series.filter(day => day.errorRate !== null);
  const timed = series.filter(day => day.p95Ms !== null);
  return h(
    "div",
    { class: "cs-stats requests" },
    requestCard(
      "Requests",
      requests === null ? "No data yet" : formatCount(requests),
      counted,
      series.map(day => day.requests),
      links?.countries,
    ),
    requestCard(
      "Availability",
      availability === null ? "No data yet" : PERCENT.format(availability),
      "Last 30 days: responses that weren't server errors",
      known.map(day => 1 - /** @type {number} */ (day.errorRate)),
      links?.errors,
    ),
    requestCard(
      "Server errors",
      errorRate === null ? "No data yet" : PERCENT.format(errorRate),
      "Last 30 days: share of responses with a 5xx status",
      known.map(day => /** @type {number} */ (day.errorRate)),
      links?.errors,
    ),
    requestCard(
      "Response time p95",
      p95Ms === null ? "No data yet" : `${formatCount(Math.round(p95Ms))} ms`,
      p95Day ? `On ${formatDay(p95Day)}` : "",
      timed.map(day => /** @type {number} */ (day.p95Ms)),
      links?.latency,
    ),
  );
}

/**
 * What a Worker's signed-in users get. Cloudflare's own pages can't be narrowed to them, so nothing links there.
 * @param {import("../api.js").ProductDetail["requests"][number]} worker
 * @param {import("../api.js").RequestFigures} users
 * @param {number} n
 */
const usersPanel = (worker, users, n) =>
  panel(
    `users-${n}-title`,
    `Signed-in users: ${worker.name}`,
    requestCards(users, "Last 30 days, demo and test accounts excluded", null),
    { scroll: false },
  );

/**
 * Every request to a Worker, whoever or whatever made it.
 * @param {import("../api.js").ProductDetail["requests"][number]} worker
 * @param {number} n
 * @param {import("../api.js").ProductDetail["links"]} links
 */
const trafficPanel = (worker, n, links) =>
  panel(
    `requests-${n}-title`,
    `All traffic: ${worker.name}`,
    worker.requests === null
      ? h("p", { class: "muted panel-body" }, "No requests recorded in the last 30 days.")
      : requestCards(worker, "Last 30 days: people, bots and monitors, health checks excluded", links),
    { scroll: false },
  );

/**
 * One figure as a card: its value, how it changed, and 90 days of its line.
 * @param {string} hub
 * @param {import("../api.js").EngagementSignal} metric
 */
function usageCard(hub, metric) {
  const change = usageChange(metric.change);
  return h(
    "div",
    { class: "cs-stat", "data-metric": metric.metric },
    h("span", { class: "cs-stat-label" }, metric.label),
    figureLink(
      hub,
      metric,
      h("span", { class: "cs-stat-value" }, metric.value === null ? "No data yet" : formatCount(metric.value)),
    ),
    metric.value !== null && h("span", { class: "cs-stat-note figure-today" }, todayText(metric)),
    change && h("span", { class: "cs-stat-note change" }, change),
    sparkline(
      metric.series.map(point => point.value),
      metric.label,
    ),
    h("span", { class: "cs-stat-note series-span" }, "The line shows each day of the last 90."),
  );
}

const SPANS = {
  "last-30-days": "The last 30 days",
  "all-time": "All time: GitHub keeps only running totals",
};

/**
 * One figure broken down: a table for each of its dimensions, largest first.
 * @param {string} hub
 * @param {import("../api.js").Breakdown} breakdown
 */
function breakdownView(hub, breakdown) {
  return [
    h("p", null, link(`${hub}/usage`, "All usage")),
    h("h2", { class: "cs-heading breakdown-title" }, breakdown.label),
    h("p", { class: "muted breakdown-span" }, SPANS[breakdown.span]),
    breakdown.groups.length
      ? breakdown.groups.map((group, n) =>
          panel(
            `breakdown-${n}`,
            group.label,
            table(
              [{ text: group.label }, { text: "Count", class: "cs-num" }],
              group.rows.length
                ? group.rows.map(row =>
                    h(
                      "tr",
                      null,
                      h("td", null, row.key || h("span", { class: "muted" }, "Not known")),
                      h("td", { class: "cs-num" }, formatCount(row.value)),
                    ),
                  )
                : emptyRow(2, "None in this period."),
              "breakdown",
            ),
          ),
        )
      : h("p", { class: "muted" }, "No dimensions are set up for this figure."),
  ];
}

/**
 * Each of a product's usage figures with 90 days of its line, or one figure broken down when the path names it.
 * @param {HTMLElement} container
 * @param {{ params: string[] }} context
 * @param {{ product: PageProduct }} options
 * @returns {import("../router.js").Page}
 */
export function usagePage(container, context, { product }) {
  const hub = `/${encodeURIComponent(product.route)}`;
  const body = h("div", { class: "signal-page" });
  container.append(body);
  let metric = context.params[0] || null;
  let drawn = 0;

  /** @param {import("../api.js").EngagementSignal[]} usage */
  const figures = usage =>
    usage.length === 0
      ? [
          setupState(
            `How many people use ${product.name}, each figure with its last 90 days.`,
            "No usage source yet.",
            "engagement",
            "health-and-engagement.md",
          ),
        ]
      : [
          h(
            "div",
            { class: "cs-stats usage" },
            usage.map(metric => usageCard(hub, metric)),
          ),
        ];

  function draw() {
    const mine = ++drawn;
    updatedStamp().hidden = metric !== null;
    replace(body, loading());
    if (metric) {
      document.title = `Usage – ${product.name} – Engage`;
      getBreakdown(product.route, metric)
        .then(breakdown => {
          if (mine !== drawn) return;
          document.title = `${breakdown.label} – ${product.name} – Engage`;
          replace(body, ...breakdownView(hub, breakdown));
        })
        .catch(error => {
          if (mine === drawn) replace(body, h("p", null, link(`${hub}/usage`, "All usage")), failure(error.message));
        });
      return;
    }
    document.title = `Usage – ${product.name} – Engage`;
    getProduct(product.route)
      .then(({ usage }) => {
        if (mine === drawn) replace(body, ...figures(usage));
      })
      .catch(error => {
        if (mine === drawn) replace(body, failure(error.message));
      });
  }
  draw();
  const stop = onRefresh(async () => {
    if (metric) return;
    const mine = drawn;
    const { usage } = await getProduct(product.route);
    if (mine === drawn) redraw(body, figures(usage));
  });

  return {
    update(next) {
      const wanted = next.params[0] || null;
      if (wanted === metric) return;
      metric = wanted;
      draw();
    },
    destroy() {
      drawn++;
      stop();
    },
  };
}
