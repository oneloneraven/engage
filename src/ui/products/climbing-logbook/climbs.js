import { getProductPage } from "../../api.js";
import { emptyRow, panel, statTile, table } from "../../components.js";
import { failure, h, loading, replace, setupState } from "../../dom.js";
import { formatCount } from "../../format.js";

const ADMIN_USAGE = "https://admin.climbinglogbook.com/usage";
const STATUSES = {
  flash: "Flash / Onsight",
  send: "Send / Redpoint",
  project: "Project",
  checkout: "Check out",
  archived: "Archived",
};
const DISCIPLINES = { boulder: "Boulder", sport: "Sport" };

/**
 * @param {Record<string, string>} labels
 * @param {string} key
 */
const labelOf = (labels, key) => (Object.hasOwn(labels, key) ? labels[key] : key);

/** @param {number} percent */
function shareBar(percent) {
  const fill = h("span");
  fill.style.width = `${percent}%`;
  return h("span", { class: "share-bar", "aria-hidden": "true" }, fill);
}

/**
 * One split of every climb, each part with its share as a bar.
 * @param {string} id
 * @param {string} title
 * @param {string} heading what the parts are, for the first column
 * @param {import("../../../products/climbing-logbook.js").Share[]} shares
 * @param {Record<string, string>} labels
 * @param {number} total
 */
function split(id, title, heading, shares, labels, total) {
  return panel(
    id,
    title,
    table(
      [{ text: heading }, { text: "Climbs", class: "cs-num" }, { text: "Share", class: "cs-num" }],
      shares.length === 0
        ? emptyRow(3, "No climbs yet.")
        : shares.map(share => {
            const percent = total ? Math.round((share.climbs / total) * 100) : 0;
            return h(
              "tr",
              null,
              h("td", null, labelOf(labels, share.key)),
              h("td", { class: "cs-num" }, formatCount(share.climbs)),
              h("td", { class: "cs-num" }, h("span", { class: "share" }, `${percent}%`, shareBar(percent))),
            );
          }),
    ),
  );
}

/**
 * Climbing Logbook's climbs split by status and by discipline. Figures only: acting on climbs stays in its admin.
 * @type {import("../pages.js").PageMount}
 */
export function climbsPage(container, { product }) {
  const body = h("div", { class: "signal-page" }, loading());
  container.append(body);
  let alive = true;
  getProductPage(product.route, "climbs")
    .then((/** @type {import("../../api.js").Climbs} */ climbs) => {
      if (!alive) return;
      if (!climbs.setUp) {
        replace(
          body,
          setupState(
            `Every climb logged in ${product.name}, split by status and by discipline.`,
            `Engage can't read ${product.name}'s usage yet.`,
            "its usage figures",
            "health-and-engagement.md#3-climbing-logbooks-active-climbers",
          ),
        );
        return;
      }
      replace(
        body,
        h(
          "div",
          { class: "cs-stats climbs-total" },
          statTile("Climbs", formatCount(climbs.climbs), "Climbs logged, not counting internal accounts"),
        ),
        h(
          "div",
          { class: "splits" },
          split("climbs-status", "By status", "Status", climbs.statuses, STATUSES, climbs.climbs),
          split("climbs-discipline", "By discipline", "Discipline", climbs.disciplines, DISCIPLINES, climbs.climbs),
        ),
        h(
          "p",
          null,
          h(
            "a",
            { href: ADMIN_USAGE, target: "_blank", rel: "noopener noreferrer" },
            `Open Usage in ${product.name}'s admin`,
          ),
        ),
      );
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
