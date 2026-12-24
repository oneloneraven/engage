import { getCounts, listReleases } from "./api.js";
import { BLANK, action, emptyRow, table } from "./components.js";
import { h, link } from "./dom.js";
import { agoText, checksFailing, destination, waitedFor } from "./format.js";

export const UNHEALTHY = ["failing", "degraded"];

/**
 * A product's parts whose health needs you. A product that is unhealthy with no unhealthy part (it has none, or a
 * monitor belongs to none) needs you as a whole, so nothing failing goes unlisted.
 * @param {import("./api.js").ProductCounts} product
 * @returns {{ part: import("./api.js").PartSignal | null, health: import("./api.js").HealthSignal }[]}
 */
export function unhealthyOf(product) {
  const parts = (product.signals?.parts ?? []).filter(part => UNHEALTHY.includes(part.health.status));
  if (parts.length) return parts.map(part => ({ part, health: part.health }));
  const health = product.signals?.health;
  return health && UNHEALTHY.includes(health.status) ? [{ part: null, health }] : [];
}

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
    return {
      slug,
      product,
      needs,
      count: unhealthyOf(product).length + needs.releases.length + (product.repositoriesFailing?.length ?? 0),
    };
  });
  return { counts, products };
}

/**
 * One thing that needs you. `who` names the product, and the part when one is known; `what` says what's wrong under
 * that name, and `alone` says it where the name isn't shown.
 * @typedef {{ kind: string, slug: string, product: { icon: string | null, colour: string | null }, who: string, since: string, what: Child, alone: Child, detail: string, waiting: string | null, actions: Child[] }} NeedRow
 */

/**
 * The table of what needs you in one product, for its overview. Too narrow for columns, each row stacks.
 * @param {NeedRow[]} rows
 * @param {string} empty
 */
export function needsTable(rows, empty) {
  const columns = [
    { text: "What" },
    { text: "Detail" },
    { text: "Waiting", class: "cs-num" },
    { text: "Action", class: "cs-actions" },
  ];
  const rowsTable = table(
    columns,
    rows.length
      ? rows.map(row =>
          h(
            "tr",
            { "data-kind": row.kind, "data-product": row.slug },
            h("td", { class: "what cs-truncate" }, row.alone),
            h("td", { class: "cs-truncate muted" }, row.detail),
            h("td", { class: "cs-num muted", "data-label": row.waiting && "Waiting" }, row.waiting ?? BLANK),
            h("td", { class: "cs-actions" }, h("span", { class: "row-actions" }, row.actions)),
          ),
        )
      : emptyRow(columns.length, empty),
  );
  return h("div", { class: "hub-needs" }, rowsTable);
}

/**
 * What needs you, most urgent first: a part that is failing, a release waiting (oldest first, whichever its product),
 * then a repository Guardian reports failing. Mail has its own place: Home's Inbox and each product's Inbox panel.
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
  const named = (/** @type {ProductCounts} */ product, /** @type {{ name: string } | null | undefined} */ part) =>
    part ? `${product.name} · ${part.name}` : product.name;
  const partOf = (/** @type {ProductCounts} */ product, /** @type {string} */ repo) =>
    product.signals?.parts?.find(part => part.repos.some(own => own.toLowerCase() === repo.toLowerCase()));
  const look = (/** @type {ProductCounts} */ product) => ({
    icon: product.icon ?? null,
    colour: product.colour,
  });
  const repository = (
    /** @type {import("./api.js").FailingRepository} */ failing,
    /** @type {string} */ slug,
    /** @type {string} */ who,
    /** @type {NeedRow["product"]} */ product,
  ) => {
    const href = `/repositories#${failing.repo}`;
    const what = link(href, `${failing.name} has ${checksFailing(failing.failing)}`);
    repositories.push({
      kind: "repository",
      slug,
      product,
      who,
      since: "",
      what,
      alone: what,
      detail: failing.stale
        ? "Guardian reports it failing. Last checked over 36 hours ago."
        : "Guardian reports it failing.",
      waiting: null,
      actions: [action(href, "Review", failing.name)],
    });
  };
  for (const { slug, product } of products) {
    for (const { part, health: signal } of unhealthyOf(product))
      health.push({
        kind: "health",
        slug,
        product: look(product),
        who: named(product, part),
        since: signal.checkedAt ? `Checked ${agoText(signal.checkedAt)}` : "",
        what: `Health is ${signal.status}`,
        alone: h("span", null, `${part?.name ?? product.name} is ${signal.status}`),
        detail: signal.reason ?? "",
        waiting: null,
        actions: [
          signal.link &&
            h(
              "a",
              { class: "cs-button cs-small", href: signal.link, target: "_blank", rel: "noopener noreferrer" },
              "Open in Better Stack",
              h("span", { class: "visually-hidden" }, ` for ${named(product, part)}`),
            ),
        ],
      });
    for (const failing of product.repositoriesFailing ?? [])
      repository(failing, slug, named(product, partOf(product, failing.repo)), look(product));
  }
  const waiting = products
    .flatMap(({ slug, product, needs }) => needs.releases.map(release => ({ slug, product, release })))
    .sort((a, b) => a.release.createdAt.localeCompare(b.release.createdAt));
  for (const { slug, product, release } of waiting) {
    const hub = `/${encodeURIComponent(product.route ?? slug)}`;
    const href = `${hub}/releases/${encodeURIComponent(release.id)}`;
    const what = link(href, `${release.ref ?? release.sha.slice(0, 7)} is waiting to go to ${destination(release)}`);
    const approve = release.approveUrl;
    releases.push({
      kind: "release",
      slug,
      product: look(product),
      who: named(product, partOf(product, release.repo)),
      since: `Waiting ${waitedFor(release.createdAt)}`,
      what,
      alone: what.cloneNode(true),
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
  for (const failing of unowned) repository(failing, "repositories", "Repositories", { icon: null, colour: null });
  return [...health, ...releases, ...repositories];
}
