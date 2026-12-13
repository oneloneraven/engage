import { getCounts, listReleases } from "./api.js";
import { BLANK, action, emptyRow, productCell, table } from "./components.js";
import { h, link } from "./dom.js";
import { checksFailing, waitedFor } from "./format.js";

export const UNHEALTHY = ["failing", "degraded"];

/**
 * @typedef {import("./api.js").ProductCounts} ProductCounts
 * @typedef {import("./api.js").Release} Release
 * @typedef {import("./dom.js").Child} Child
 */

/**
 * Every product with what needs you, for the hub and each product's overview.
 * @returns {Promise<{ counts: import("./api.js").Counts, products: { slug: string, product: ProductCounts, needs: { releases: Release[] }, count: number }[] }>}
 */
export async function loadHub() {
  const [counts, waiting] = await Promise.all([getCounts(), listReleases({ state: "pending" })]);
  const products = Object.entries(counts.byProduct).map(([slug, product]) => {
    const needs = {
      releases: waiting.releases.filter(release => release.product === slug),
    };
    const unhealthy = UNHEALTHY.includes(product.signals?.health.status ?? "") ? 1 : 0;
    return {
      slug,
      product,
      needs,
      count: unhealthy + needs.releases.length + (product.repositoriesFailing?.length ?? 0),
    };
  });
  return { counts, products };
}

/**
 * @typedef {{ kind: string, slug: string, product: HTMLElement, what: Child, detail: string, waiting: string | null, actions: Child[] }} NeedRow
 */

/**
 * @param {NeedRow} row
 * @param {boolean} withProduct
 */
const needRow = (row, withProduct) =>
  h(
    "tr",
    { "data-kind": row.kind, "data-product": row.slug },
    withProduct && row.product,
    h("td", { class: "what cs-truncate" }, row.what),
    h("td", { class: "cs-truncate muted" }, row.detail),
    h("td", { class: "cs-num muted" }, row.waiting ?? BLANK),
    h("td", { class: "cs-actions" }, h("span", { class: "row-actions" }, row.actions)),
  );

/**
 * The table of what needs you.
 * @param {NeedRow[]} rows
 * @param {{ product: boolean, empty: string }} options `product` adds the Product column, which a single product's page doesn't need
 */
export function needsTable(rows, { product, empty }) {
  const columns = [
    ...(product ? [{ text: "Product" }] : []),
    { text: "What" },
    { text: "Detail" },
    { text: "Waiting", class: "cs-num" },
    { text: "Action", class: "cs-actions" },
  ];
  return table(columns, rows.length ? rows.map(row => needRow(row, product)) : emptyRow(columns.length, empty));
}

/**
 * What needs you, most urgent first: a product that is failing, a release waiting, then a repository Guardian reports
 * failing. Mail has its own place: the inbox counts on Home and each product's Inbox panel.
 * @param {Awaited<ReturnType<typeof loadHub>>["products"]} products
 * @param {import("./api.js").FailingRepository[]} unowned
 */
export function needRows(products, unowned) {
  /** @type {NeedRow[]} */
  const health = [];
  /** @type {NeedRow[]} */
  const releases = [];
  /** @type {NeedRow[]} */
  const repositories = [];
  const repository = (
    /** @type {import("./api.js").FailingRepository} */ failing,
    /** @type {string} */ slug,
    /** @type {HTMLElement} */ product,
  ) => {
    const href = `/repositories#${failing.repo}`;
    const title = `${failing.name} has ${checksFailing(failing.failing)}`;
    repositories.push({
      kind: "repository",
      slug,
      product,
      what: link(href, title),
      detail: failing.stale
        ? "Guardian reports it failing. Last checked over 36 hours ago."
        : "Guardian reports it failing.",
      waiting: null,
      actions: [action(href, "Review", failing.name)],
    });
  };
  for (const { slug, product, needs } of products) {
    const hub = `/${encodeURIComponent(product.route ?? slug)}`;
    const cell = () => productCell(product.name, hub, product.colour);
    const signal = product.signals?.health;
    if (signal && UNHEALTHY.includes(signal.status))
      health.push({
        kind: "health",
        slug,
        product: cell(),
        what: h("span", null, `${product.name} is ${signal.status}`),
        detail: signal.reason ?? "",
        waiting: null,
        actions: [
          signal.link &&
            h(
              "a",
              { class: "cs-button cs-small", href: signal.link, target: "_blank", rel: "noopener noreferrer" },
              "Open in Better Stack",
              h("span", { class: "visually-hidden" }, ` for ${product.name}`),
            ),
        ],
      });
    for (const release of [...needs.releases].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const href = `${hub}/releases/${encodeURIComponent(release.id)}`;
      const title = `${release.ref ?? release.sha.slice(0, 7)} is waiting to go to ${release.environment}`;
      const approve = release.approveUrl;
      releases.push({
        kind: "release",
        slug,
        product: cell(),
        what: link(href, title),
        detail: release.repo,
        waiting: waitedFor(release.createdAt),
        actions: [
          action(href, "Review", release.ref ?? release.sha.slice(0, 7)),
          approve &&
            h(
              "a",
              { class: "cs-button cs-small cs-attention", href: approve },
              "Approve release",
              h("span", { class: "visually-hidden" }, ` ${release.ref ?? release.sha.slice(0, 7)}`),
            ),
        ],
      });
    }
    for (const failing of product.repositoriesFailing ?? []) repository(failing, slug, cell());
  }
  for (const failing of unowned)
    repository(failing, "repositories", productCell("Repositories", "/repositories", null));
  return [...health, ...releases, ...repositories];
}
