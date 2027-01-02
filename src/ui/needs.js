import { getCounts, listItems, listReleases } from "./api.js";
import { BLANK, action, emptyRow, table } from "./components.js";
import { h, link } from "./dom.js";
import { checksFailing, destination, itemTitle, waitedFor } from "./format.js";
import { guardianActions, sharedFix } from "./guardian-links.js";
import { OTHER_REPOSITORIES } from "./products/pages.js";
import { startedFor } from "./promotions-started.js";
import { latest, problemWith, progressOf, releaseRow, versionOf, withFinished } from "./release-progress.js";

const MOST_REPLIES = "200";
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
 * A product's parts with a version ready to be promoted.
 * @param {import("./api.js").ProductCounts} product
 */
export const promotionsOf = product =>
  (product.signals?.parts ?? []).flatMap(part => (part.promotion ? [{ part, promotion: part.promotion }] : []));

/**
 * @typedef {import("./api.js").ProductCounts} ProductCounts
 * @typedef {import("./api.js").Release} Release
 * @typedef {import("./api.js").ItemSummary} ItemSummary
 * @typedef {import("./dom.js").Child} Child
 */

/**
 * Every product with what needs you, for the hub and each product's overview.
 * @returns {Promise<{ counts: import("./api.js").Counts, products: { slug: string, product: ProductCounts, needs: { releases: Release[], replies: ItemSummary[] } }[] }>}
 */
export async function loadHub() {
  const [counts, waiting, owed] = await Promise.all([
    getCounts(),
    listReleases({ state: "active" }),
    listItems({ state: "reply-owed", limit: MOST_REPLIES }),
  ]);
  const active = withFinished(waiting.releases);
  const products = Object.entries(counts.byProduct).map(([slug, product]) => {
    const needs = {
      releases: active.filter(release => release.product === slug),
      replies: owed.items.filter(item => item.product === slug),
    };
    return { slug, product, needs };
  });
  return { counts, products };
}

/**
 * One thing that needs you. `name`, `href` and `note` are how Home says it, among other products.
 * @typedef {{ kind: string, slug: string, product: { icon: string | null, colour: string | null }, name: string, href: string, note: Child, what: Child, detail: Child, waiting: string | null, actions: Child[], release?: Release, about?: string, overdue?: boolean }} NeedRow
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
            { "data-kind": row.kind, "data-product": row.slug, "data-release": row.release?.id },
            h("td", { class: "what cs-truncate" }, row.what),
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
 * Each app Guardian doesn't recognise is a decision of its own, so it gets its own row, after the repository's others.
 * @param {import("./api.js").FailingRepository} failing
 * @returns {import("./api.js").FailingRepository[]}
 */
function rowPerApp(failing) {
  const apps = failing.checks.filter(check => check.fix?.kind === "allow-app");
  if (apps.length === 0) return [failing];
  const others = failing.checks.filter(check => !apps.includes(check));
  return [others, ...apps.map(app => [app])]
    .filter(checks => checks.length > 0)
    .map(checks => ({ ...failing, checks, failing: checks.length }));
}

/** @param {string} slug @param {ProductCounts} product */
export const hubOf = (slug, product) => `/${encodeURIComponent(product.route ?? slug)}`;

/** @param {string | null | undefined} product @param {string} where @param {string} since */
const waitingNote = (product, where, since) =>
  [product, `To ${where}`, `Waiting ${waitedFor(since)}`].filter(Boolean).join(" · ");

/**
 * What needs you, most urgent first: a part that is failing, an overdue promotion, a release waiting, a promotion
 * ready, a message owed a reply (each oldest first, whichever its product), then a repository Guardian reports failing.
 * @param {Awaited<ReturnType<typeof loadHub>>["products"]} products
 * @param {import("./api.js").FailingRepository[]} unowned
 * @param {string | undefined} guardian Guardian's address
 */
export function needRows(products, unowned, guardian) {
  /** @type {NeedRow[]} */
  const health = [];
  /** @type {NeedRow[]} */
  const releases = [];
  /** @type {NeedRow[]} */
  const replies = [];
  /** @type {NeedRow[]} */
  const repositories = [];
  const partOf = (/** @type {ProductCounts} */ product, /** @type {string} */ repo) =>
    product.signals?.parts?.find(part => part.repos.some(own => own.toLowerCase() === repo.toLowerCase()));
  const look = (/** @type {ProductCounts} */ product) => ({
    icon: product.icon ?? null,
    colour: product.colour,
  });
  const repository = (
    /** @type {import("./api.js").FailingRepository} */ failing,
    /** @type {string} */ slug,
    /** @type {NeedRow["product"]} */ product,
    /** @type {string} */ page,
  ) => {
    const href = `${page}#${failing.repo}`;
    const only = failing.checks.length === 1 ? failing.checks[0] : null;
    const shared = sharedFix(failing.checks);
    const why = only
      ? `${only.title}: ${only.reason.replaceAll("`", "")}`
      : failing.checks.map(check => check.title).join(", ");
    const about = only ? `${failing.name}: ${only.title}` : failing.name;
    const name = `${failing.name} has ${checksFailing(failing.failing)}`;
    const detail = failing.stale ? `${why.replace(/\.$/, "")}. Last checked over 36 hours ago.` : why;
    repositories.push({
      kind: "repository",
      slug,
      product,
      name,
      href,
      note: detail,
      what: link(href, name),
      detail,
      waiting: null,
      actions: guardian && shared ? guardianActions(guardian, shared, about) : [action(href, "Review", failing.name)],
    });
  };
  for (const { slug, product } of products) {
    for (const { part, health: signal } of unhealthyOf(product)) {
      const name = `${part?.name ?? product.name} is ${signal.status}`;
      health.push({
        kind: "health",
        slug,
        product: look(product),
        name,
        href: `${hubOf(slug, product)}/health`,
        note: [part && product.name, signal.reason].filter(Boolean).join(" · "),
        what: h("span", null, name),
        detail: signal.reason ?? "",
        waiting: null,
        actions: [
          signal.link &&
            h(
              "a",
              { class: "cs-button cs-small", href: signal.link, target: "_blank", rel: "noopener noreferrer" },
              "Open in Better Stack",
              h("span", { class: "visually-hidden" }, ` for ${part ? `${product.name} · ${part.name}` : product.name}`),
            ),
        ],
      });
    }
    for (const failing of (product.repositoriesFailing ?? []).flatMap(rowPerApp))
      repository(failing, slug, look(product), `${hubOf(slug, product)}/repositories`);
  }
  const waiting = products
    .flatMap(({ slug, product, needs }) => needs.releases.map(release => ({ slug, product, release })))
    .sort((a, b) => a.release.createdAt.localeCompare(b.release.createdAt));
  for (const { slug, product, release } of waiting) {
    const href = `${hubOf(slug, product)}/releases/${encodeURIComponent(release.id)}`;
    const { title, detail, actions } = releaseRow(release);
    const part = partOf(product, release.repo);
    const progress = progressOf(release);
    const isWaiting = progress !== "failed" && latest(release).state === "pending";
    releases.push({
      kind: "release",
      slug,
      product: look(product),
      name: `${part?.name ?? product.name} ${versionOf(release)}`,
      href,
      note:
        progress === "waiting" && !problemWith(release.id)
          ? waitingNote(part && product.name, destination(release), release.createdAt)
          : detail,
      what: link(href, title),
      detail,
      waiting: isWaiting ? waitedFor(release.createdAt) : null,
      release,
      actions: [isWaiting && progress !== "confirming" && action(href, "Review", versionOf(release)), ...actions],
    });
  }
  /** @type {NeedRow[]} */
  const promotions = products
    .flatMap(({ slug, product }) => promotionsOf(product).map(found => ({ slug, product, ...found })))
    .filter(({ slug, part }) => !startedFor(slug, part.id))
    .sort((a, b) => a.promotion.since.localeCompare(b.promotion.since))
    .map(({ slug, product, part, promotion: { target, tag, since, overdue } }) => {
      const href = `${hubOf(slug, product)}/releases`;
      const where = target === "alpha" ? "Alpha" : "Production";
      const subject = part.name || product.name;
      const name = `${subject} ${tag} is ready to promote`;
      const about = `${tag} for ${subject}`;
      return {
        kind: "promotion",
        slug,
        product: look(product),
        name,
        href,
        note: waitingNote(part.name && product.name, where, since),
        what: link(href, name),
        detail: `To ${where}`,
        waiting: waitedFor(since),
        actions: [action(href, "Promote", about)],
        about,
        overdue,
      };
    });
  const owed = products
    .flatMap(({ slug, product, needs }) => needs.replies.map(item => ({ slug, product, item })))
    .sort((a, b) => (a.item.replyOwedAt ?? "").localeCompare(b.item.replyOwedAt ?? ""));
  for (const { slug, product, item } of owed) {
    const href = `${hubOf(slug, product)}/inbox/${encodeURIComponent(item.id)}`;
    const title = itemTitle(item);
    const waited = item.replyOwedAt ? waitedFor(item.replyOwedAt) : null;
    replies.push({
      kind: "reply",
      slug,
      product: look(product),
      name: title,
      href,
      note: product.name,
      what: link(href, title),
      detail: item.preview ?? "Owed a reply",
      waiting: waited,
      actions: [action(`${href}?reply`, "Reply", `to ${title}`)],
    });
  }
  for (const failing of unowned.flatMap(rowPerApp))
    repository(failing, "repositories", { icon: null, colour: null }, OTHER_REPOSITORIES);
  const overdue = promotions.filter(row => row.overdue);
  const ready = promotions.filter(row => !row.overdue);
  return [...health, ...overdue, ...releases, ...ready, ...replies, ...repositories];
}
