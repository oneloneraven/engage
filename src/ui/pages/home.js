import { action, productIcon, REPOSITORY_ICON } from "../components.js";
import { failure, h, icon, link, loading, replace } from "../dom.js";
import { waitedFor } from "../format.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";
import { hubOf, loadHub, needRows } from "../needs.js";
import { approveLink, checkAgain, follow, onProgress, progressOf, redrawRelease } from "../release-progress.js";

/**
 * @typedef {Awaited<ReturnType<typeof loadHub>>} Hub
 * @typedef {import("../dom.js").Child} Child
 * @typedef {{ kind: string, slug: string, product: { icon?: string | null, colour: string | null }, name: string, href: string, note: Child, release?: import("../api.js").Release, about?: string, overdue?: boolean }} Row
 */

const GO_ICON = ["m9 6 6 6-6 6"];
const READY = ["waiting", "confirming", "unconfirmed"];

/** @param {Row} row */
function actionsFor({ kind, release, href, about }) {
  if (kind === "promotion") return [action(href, "Promote", about, " cs-primary")];
  const progress = release && progressOf(release);
  if (!release || !progress || !READY.includes(progress)) return [];
  return [
    progress === "unconfirmed" && checkAgain(release),
    progress !== "confirming" && release.approveUrl && approveLink(release, "Approve", { tone: "primary" }),
  ].filter(Boolean);
}

/** @param {Row} row */
function listed(row) {
  const actions = actionsFor(row);
  return h(
    "li",
    { "data-kind": row.kind, "data-product": row.slug, "data-release": row.release?.id },
    row.slug === "repositories"
      ? h("span", { class: "nav-icon" }, icon(...REPOSITORY_ICON))
      : productIcon(row.product, 32),
    h("div", { class: "going-on" }, link(row.href, row.name), h("div", { class: "muted" }, row.note)),
    actions.length ? h("span", { class: "row-actions" }, actions) : icon(...GO_ICON),
  );
}

/**
 * @param {string} id
 * @param {string} title
 * @param {string | null} aside
 * @param {Row[]} rows
 */
const section = (id, title, aside, rows) =>
  h(
    "section",
    { class: id, "aria-labelledby": `${id}-title` },
    h("h2", { id: `${id}-title` }, title),
    aside && h("p", { class: "muted" }, aside),
    rows.length > 0 && h("ul", null, rows.map(listed)),
  );

/** @param {Row[]} releases releases and promotions, each a fledgling */
function fledglings(releases) {
  const count = (/** @type {string[]} */ states) =>
    releases.filter(({ release }) => release && states.includes(progressOf(release) ?? "")).length;
  const ready = count(READY) + releases.filter(({ kind }) => kind === "promotion").length;
  if (ready)
    return ready === 1 ? "A fledgling is ready to leave the nest." : `${ready} fledglings are ready to leave the nest.`;
  const flying = count(["approved", "deploying"]);
  if (flying) return flying === 1 ? "A fledgling is on the wing." : `${flying} fledglings are on the wing.`;
  return releases.length === 1 ? "A fledgling has flown." : `${releases.length} fledglings have flown.`;
}

/**
 * Each product with post, those owed a reply first.
 * @param {Hub["products"]} products
 * @returns {Row[]}
 */
const post = products =>
  products
    .filter(({ product }) => product.replyOwed > 0 || (product.unread ?? 0) > 0)
    .sort((a, b) => Number(b.product.replyOwed > 0) - Number(a.product.replyOwed > 0))
    .map(({ slug, product }) => {
      const { replyOwed, unread, oldestReplyOwedAt } = product;
      const inbox = `${hubOf(slug, product)}/inbox`;
      const oldest = oldestReplyOwedAt
        ? replyOwed === 1
          ? ` for ${waitedFor(oldestReplyOwedAt)}`
          : `, the oldest for ${waitedFor(oldestReplyOwedAt)}`
        : "";
      return {
        kind: "post",
        slug,
        product: { icon: product.icon, colour: product.colour },
        name: product.name,
        href: replyOwed ? `${inbox}?state=reply-owed` : inbox,
        note: [replyOwed > 0 && `${replyOwed} owed a reply${oldest}`, unread && `${unread} unread`]
          .filter(Boolean)
          .join(" · "),
      };
    });

/**
 * What's going on, in a few lines. A line shows only when there's something behind it.
 * @param {Hub} hub
 */
function summary({ counts, products }) {
  const needs = needRows(products, counts.noProductRepositoriesFailing ?? [], counts.links?.guardian);
  const failed = (/** @type {Row} */ { release }) => Boolean(release && progressOf(release) === "failed");
  const fires = needs.filter(row => row.kind === "health" || row.kind === "repository" || row.overdue || failed(row));
  const releases = needs.filter(row => (row.kind === "release" || row.kind === "promotion") && !fires.includes(row));
  const letters = post(products);
  if (!fires.length && !releases.length && !letters.length)
    return [
      section(
        "calm",
        "All quiet in the nest.",
        "Nothing is on fire, the post is answered and every fledgling has flown.",
        [],
      ),
    ];
  return [
    fires.length > 0 &&
      section("fires", "Things are on fire.", "Put out the things that are on fire. With haste.", fires),
    releases.length > 0 && section("fledglings", fledglings(releases), null, releases),
    letters.length > 0 && section("post", "There is post waiting for you.", null, letters),
  ];
}

/**
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function homePage(container) {
  document.title = "Home – Engage";
  const root = h("div", { class: "home" }, loading());
  container.append(root);
  let alive = true;

  updatedStamp().hidden = false;
  const header = h("h1", { class: "visually-hidden" }, "Home");
  const body = h("div", { class: "summary" });
  let shown = false;
  /** @type {Hub | null} */
  let latest = null;

  async function load() {
    const hub = await loadHub();
    if (!alive) return;
    latest = hub;
    redraw(body, summary(hub));
    follow(hub.products.flatMap(({ needs }) => needs.releases));
    if (!shown) {
      shown = true;
      markUpdated();
      replace(root, header, body);
    }
  }

  load().catch(error => {
    if (alive) replace(root, header, failure(error.message));
  });
  const stop = onRefresh(load);
  const stopProgress = onProgress(id => latest && redrawRelease(body, summary(latest), id));

  return {
    update() {},
    destroy() {
      alive = false;
      stop();
      stopProgress();
    },
  };
}
