import { h } from "./dom.js";
import { promotionsOf, unhealthyOf } from "./needs.js";
import { pagesFor } from "./products/pages.js";
import { PRODUCT_PAGES } from "./products/registry.js";

/**
 * `issues` is what has gone wrong, `needs` is what needs you and `unread` is mail that isn't owed a reply, so nothing is
 * in two counts. Each meaning is what a screen reader hears after the number.
 * @typedef {{ issues: number, issuesMeaning: string, needs: number, meaning: string, unread: number }} NavCounts
 * @typedef {NavCounts & { id: string, title: string }} NavPage
 */

/** @type {NavCounts} */
const NOTHING = { issues: 0, issuesMeaning: "", needs: 0, meaning: "", unread: 0 };

/**
 * What one of a product's pages counts.
 * @param {string} id
 * @param {import("./api.js").ProductCounts} product
 * @returns {Partial<NavCounts>}
 */
function countsOn(id, product) {
  if (id === "inbox") return { needs: product.replyOwed, meaning: "owed a reply", unread: product.unread ?? 0 };
  if (id === "releases") {
    const promotions = promotionsOf(product);
    const overdue = promotions.filter(({ promotion }) => promotion.overdue).length;
    return {
      issues: (product.releasesFailed ?? 0) + overdue,
      issuesMeaning: "failed or overdue",
      needs: (product.releasesWaiting ?? 0) + promotions.length - overdue,
      meaning: "need you",
    };
  }
  if (id === "health") {
    const unhealthy = unhealthyOf(product);
    const failing = unhealthy.filter(({ health }) => health.status === "failing").length;
    return { issues: failing, issuesMeaning: "failing", needs: unhealthy.length - failing, meaning: "degraded" };
  }
  if (id === "repositories") return { needs: product.repositoriesFailing?.length ?? 0, meaning: "failing" };
  return {};
}

/**
 * The pages a product can use, each with its counts.
 * @param {string} route
 * @param {import("./api.js").ProductCounts} product
 * @returns {NavPage[]}
 */
export const countedPages = (route, product) =>
  pagesFor(route, PRODUCT_PAGES, product).map(({ id, title }) => ({ id, title, ...NOTHING, ...countsOn(id, product) }));

/**
 * Several pages' counts added up, as a closed product or Home shows them.
 * @param {NavCounts[]} counted
 * @returns {NavCounts}
 */
export function totalOf(counted) {
  const sum = (/** @type {"issues" | "needs" | "unread"} */ key) =>
    counted.reduce((total, counts) => total + counts[key], 0);
  const issues = sum("issues");
  return {
    issues,
    issuesMeaning: issues === 1 ? "issue" : "issues",
    needs: sum("needs"),
    meaning: "need you",
    unread: sum("unread"),
  };
}

/**
 * @param {number} count
 * @param {string} meaning
 * @param {"" | "cs-danger" | "cs-quiet"} [tone] red for what has gone wrong, grey for something new that doesn't need you
 */
export const countBadge = (count, meaning, tone = "") =>
  count > 0 &&
  h(
    "span",
    { class: `cs-nav-count${tone && ` ${tone}`}` },
    String(count),
    h("span", { class: "visually-hidden" }, ` ${meaning}`),
  );

/** @param {NavCounts} counts */
export const badges = ({ issues, issuesMeaning, needs, meaning, unread }) => [
  countBadge(issues, issuesMeaning, "cs-danger"),
  countBadge(needs, meaning),
  countBadge(unread, "unread", "cs-quiet"),
];
