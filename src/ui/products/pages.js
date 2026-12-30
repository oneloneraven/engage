/**
 * @typedef {{ slug: string, name: string, route: string, colour: string }} PageProduct
 * @typedef {(container: HTMLElement, options: { product: PageProduct }) => import("../router.js").Page} PageMount
 * @typedef {{ path: string, title: string, mount: PageMount }} ProductPage
 * @typedef {{ id: string, title: string, mount?: PageMount }} HubPage
 */

/**
 * The pages any product can have, in order, and the count that says whether a product can use one that isn't for all.
 * @type {{ id: string, title: string, needs?: "hasInbox" | "hasUsage" }[]}
 */
const FOUNDATION = [
  { id: "", title: "Overview" },
  { id: "inbox", title: "Inbox", needs: "hasInbox" },
  { id: "releases", title: "Releases" },
  { id: "health", title: "Health" },
  { id: "usage", title: "Usage", needs: "hasUsage" },
];
/** Where the repositories no product owns are listed. */
export const OTHER_REPOSITORIES = "/other-repositories";
const REPOSITORIES = { id: "repositories", title: "Repositories" };
const RESERVED = new Set([...FOUNDATION.map(page => page.id), REPOSITORIES.id]);

const PATH = /^[a-z0-9-]+$/;

/**
 * The pages a product can use: the foundation pages, its own, then Repositories. An own page whose path a foundation
 * page, Repositories or an earlier own page has is left out, so it can never take another page's place.
 * @param {string} route
 * @param {Record<string, ProductPage[]>} registry
 * @param {{ hasInbox?: boolean, hasUsage?: boolean, hasRepositories?: boolean }} product
 * @returns {HubPage[]}
 */
export function pagesFor(route, registry, product) {
  /** @type {HubPage[]} */
  const pages = FOUNDATION.filter(({ needs }) => !needs || product[needs]).map(({ id, title }) => ({ id, title }));
  for (const { path, title, mount } of Object.hasOwn(registry, route) ? registry[route] : []) {
    if (PATH.test(path) && !RESERVED.has(path) && !pages.some(page => page.id === path))
      pages.push({ id: path, title, mount });
  }
  if (product.hasRepositories) pages.push(REPOSITORIES);
  return pages;
}
