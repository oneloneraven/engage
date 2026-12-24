import { BLANK, betaBadge, fact, figureLink, inboxCounts, latestReleaseLink, panel } from "../components.js";
import { h } from "../dom.js";
import { promoteControl } from "../promote.js";
import { alphaText } from "../promotions.js";
import { formatCount, formatDay, todayText, usageChange } from "../format.js";
import { UNHEALTHY, needRows, needsTable } from "../needs.js";
import { sparkline } from "../sparkline.js";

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

/**
 * A product's beta: one line per part that has one or an Alpha to send to, with what to do about it, or the product's own.
 * @param {Awaited<ReturnType<typeof import("../needs.js").loadHub>>["products"][number]} entry
 * @param {string} hub
 */
function betas({ slug, product, needs }, hub) {
  const signals = product.signals;
  const parts = (signals?.parts ?? []).filter(part => part.beta || part.alpha);
  if (parts.length)
    return h(
      "ul",
      { class: "part-betas" },
      parts.map(part => {
        const promotion = promoteControl({ slug, hub, part, releases: needs.releases });
        return h(
          "li",
          { "data-part": part.id },
          h("span", { class: "part-name" }, `${part.name}: `),
          part.beta ? betaBadge(part.beta) : h("span", { class: "muted" }, "No beta"),
          promotion?.action,
          promotion?.note && h("span", { class: "promote-note" }, promotion.note),
          part.alpha && h("p", { class: "muted" }, alphaText(part.alpha)),
        );
      }),
    );
  return signals?.beta ? betaBadge(signals.beta) : h("span", { class: "muted" }, BLANK);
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
    panel("needs-title", "Needs you", needsTable(needRows([entry], []), "Nothing needs you here."), { rule: true }),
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
        fact("Beta", betas(entry, hub)),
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
