import { h } from "./dom.js";
import { unhealthyOf } from "./needs.js";
import { pagesFor } from "./products/pages.js";
import { PRODUCT_PAGES } from "./products/registry.js";

/**
 * `needs` is what needs you and `unread` is mail that isn't owed a reply, so a message is never in both.
 * @typedef {{ id: string, title: string, needs: number, meaning: string, unread: number }} NavPage
 */

/**
 * What needs you on one of a product's pages, and what the number counts.
 * @param {string} id
 * @param {import("./api.js").ProductCounts} product
 * @returns {[number, string]}
 */
function needsOn(id, product) {
  if (id === "inbox") return [product.replyOwed, "owed a reply"];
  if (id === "releases") return [(product.releasesWaiting ?? 0) + (product.releasesFailed ?? 0), "need you"];
  if (id === "health") return [unhealthyOf(product).length, "not healthy"];
  if (id === "repositories") return [product.repositoriesFailing?.length ?? 0, "failing"];
  return [0, ""];
}

/**
 * The pages a product can use, each with its counts.
 * @param {string} route
 * @param {import("./api.js").ProductCounts} product
 * @returns {NavPage[]}
 */
export const countedPages = (route, product) =>
  pagesFor(route, PRODUCT_PAGES, product).map(({ id, title }) => {
    const [needs, meaning] = needsOn(id, product);
    return { id, title, needs, meaning, unread: id === "inbox" ? (product.unread ?? 0) : 0 };
  });

/**
 * @param {number} count
 * @param {string} meaning
 * @param {boolean} [quiet] for something new that doesn't need you
 */
export const countBadge = (count, meaning, quiet = false) =>
  count > 0 &&
  h(
    "span",
    { class: `cs-nav-count${quiet ? " cs-quiet" : ""}` },
    String(count),
    h("span", { class: "visually-hidden" }, ` ${meaning}`),
  );

/** @param {{ needs: number, unread: number }} counts @param {string} meaning */
export const badges = ({ needs, unread }, meaning) => [countBadge(needs, meaning), countBadge(unread, "unread", true)];
