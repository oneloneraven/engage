import { BLANK, betaBadge, fact, figureLink, inboxCounts, latestReleaseLink, panel } from "../components.js";
import { h } from "../dom.js";
import { changeText, formatCount, formatDay } from "../format.js";
import { UNHEALTHY, needRows, needsTable } from "../needs.js";
import { sparkline } from "../sparkline.js";

/**
 * @param {string} hub
 * @param {import("../api.js").EngagementSignal} engagement
 */
function usage(hub, engagement) {
  const change = changeText(engagement.change);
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
    sparkline(
      engagement.series.map(point => point.value),
      engagement.label,
    ),
  );
}

/**
 * A product's overview: what needs you here as a table, its inbox, then how it's doing.
 * @param {Awaited<ReturnType<typeof import("../needs.js").loadHub>>["products"][number]} entry
 */
export function overview(entry) {
  const { slug, product } = entry;
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const signals = product.signals;
  const health = signals?.health;
  const latest = product.latestRelease;
  return [
    panel(
      "needs-title",
      "Needs you",
      needsTable(needRows([entry], []), { product: false, empty: "Nothing needs you here." }),
      { rule: true },
    ),
    panel("inbox-title", "Inbox", h("div", { class: "inbox-card" }, inboxCounts(`${hub}/inbox`, product)), {
      scroll: false,
    }),
    panel(
      "doing-title",
      "How it's doing",
      h(
        "dl",
        { class: "cs-kv doing" },
        fact(
          "Usage",
          signals?.engagement.length
            ? h(
                "div",
                { class: "usage-figures" },
                signals.engagement.map(metric => usage(hub, metric)),
              )
            : h("span", { class: "muted" }, "No usage figures yet."),
        ),
        health?.reason &&
          !UNHEALTHY.includes(health.status) &&
          fact("Health", h("span", { class: "health-reason" }, health.reason)),
        fact("Beta", signals?.beta ? betaBadge(signals.beta) : h("span", { class: "muted" }, BLANK)),
        fact(
          "Latest release",
          latest
            ? [latestReleaseLink(hub, latest), h("span", { class: "muted" }, `, ${formatDay(latest.at)}`)]
            : h("span", { class: "muted" }, BLANK),
        ),
      ),
      { scroll: false },
    ),
  ];
}
