import { healthPill, productIcon } from "../components.js";
import { failure, h, icon, loading, replace } from "../dom.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";
import { badges, countedPages } from "../nav-counts.js";
import { loadHub } from "../needs.js";
import { inboxPage } from "./inbox.js";
import { junkPage } from "./junk.js";
import { overview } from "./overview.js";
import { releasesPage } from "./releases.js";
import { repositoriesPage } from "./repositories.js";
import { follow, onProgress, redrawRelease } from "../release-progress.js";
import { pagesFor } from "../products/pages.js";
import { PRODUCT_PAGES } from "../products/registry.js";
import { healthPage, usagePage } from "./signals.js";
import { openSheet } from "../sheet.js";

/**
 * @typedef {import("../api.js").ProductCounts & { slug: string, route: string }} HubProduct
 */

/** The foundation pages that refresh themselves, so the header can say when they last did. */
const REFRESHED = ["", "inbox", "releases", "health", "usage", "repositories"];

/**
 * The page for a route nobody has, inside the frame.
 * @param {HTMLElement} container
 */
function notFound(container) {
  document.title = "Not found – Engage";
  updatedStamp().hidden = true;
  replace(
    container,
    h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Not found")),
    h("p", { class: "empty" }, "That page doesn't exist. ", h("a", { href: "/", "data-link": "" }, "Go to Home"), "."),
  );
}

/**
 * A product's pages at `/<route>` and `/<route>/<page>[/<item id>]`: the page's name and its product's, then the page.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function hubPage(container, context) {
  const root = h("div", { class: "hub" }, loading());
  container.append(root);
  let alive = true;
  let current = context;
  /** @type {{ key: string, page: import("../router.js").Page } | null} */
  let inner = null;
  /** @type {Awaited<ReturnType<typeof loadHub>> | null} */
  let hub = null;
  /** @type {{ health: HTMLElement, overview: HTMLElement | null } | null} what a refresh redraws */
  let live = null;

  const entryFor = (/** @type {string} */ route) =>
    hub?.products.find(({ slug, product }) => (product.route ?? slug) === route);

  /** @param {import("../api.js").ProductCounts} product */
  const healthParts = product => [product.signals && healthPill(product.signals.health)];

  /** @param {import("../router.js").RouteContext} next */
  const keyOf = next => `${next.params[0]}/${next.params[1] ?? ""}/${next.query.get("state") === "junk"}`;

  function draw() {
    if (!hub) return;
    const [route, pageId = ""] = current.params;
    const entry = entryFor(route);
    const page = pagesFor(route, PRODUCT_PAGES, entry?.product ?? {}).find(candidate => candidate.id === pageId);
    if (!entry || !page) {
      inner?.page.destroy();
      inner = null;
      live = null;
      notFound(root);
      return;
    }
    /** @type {HubProduct} */
    const product = { ...entry.product, slug: entry.slug, route };
    const href = (/** @type {string} */ id) => `/${route}${id ? `/${id}` : ""}`;
    const body = h("div", { class: "hub-body" });
    const picked = root.contains(document.activeElement) && document.activeElement?.matches(".page-picker");
    inner?.page.destroy();
    const health = h("span", { class: "hub-health" }, healthParts(product));
    live = { health, overview: null };
    root.setAttribute("data-colour", product.colour ?? "");
    updatedStamp().hidden = !REFRESHED.includes(page.id) || current.query.get("state") === "junk";
    replace(
      root,
      h(
        "div",
        { class: "cs-page-header" },
        h(
          "div",
          { class: "page-name" },
          h("h1", { class: "cs-title" }, productIcon(product, 24), page.id === "" ? product.name : page.title),
          pagesButton(route, product.name, page.id),
        ),
        page.id === "" ? health : h("span", { class: "cs-context" }, product.name),
      ),
      body,
    );
    if (picked) /** @type {HTMLElement | null} */ (root.querySelector(".page-picker"))?.focus();
    const base = href(page.id);
    const subContext = { ...current, params: current.params.slice(2) };
    const named = { slug: product.slug, name: product.name, route, colour: product.colour ?? "" };
    if (page.id === "") {
      document.title = `${product.name} – Engage`;
      body.append(...overview(entry, hub.counts.links?.guardian));
      live.overview = body;
      follow(entry.needs.releases);
      inner = null;
    } else if (page.mount) {
      document.title = `${page.title} – ${product.name} – Engage`;
      inner = { key: keyOf(current), page: page.mount(body, { product: named }) };
    } else if (page.id === "releases") {
      inner = { key: keyOf(current), page: releasesPage(body, subContext, { product: named, base }) };
    } else if (page.id === "health") {
      inner = { key: keyOf(current), page: healthPage(body, { product: named }) };
    } else if (page.id === "repositories") {
      inner = { key: keyOf(current), page: repositoriesPage(body, { product: named }) };
    } else if (page.id === "usage") {
      inner = { key: keyOf(current), page: usagePage(body, subContext, { product: named }) };
    } else if (current.query.get("state") === "junk") {
      inner = { key: keyOf(current), page: junkPage(body, { product, base }) };
    } else {
      inner = {
        key: keyOf(current),
        page: inboxPage(body, subContext, {
          product: {
            slug: product.slug,
            name: product.name,
            colour: product.colour ?? "",
            new: product.new,
            replyOwed: product.replyOwed,
          },
          base,
        }),
      };
    }
  }

  async function load() {
    const loaded = await loadHub();
    if (!alive) return;
    const first = hub === null;
    hub = loaded;
    if (first) {
      markUpdated();
      draw();
      return;
    }
    const entry = entryFor(current.params[0]);
    if (!entry || !live) return;
    redraw(live.health, healthParts(entry.product));
    if (live.overview) {
      redraw(live.overview, overview(entry, hub.counts.links?.guardian));
      follow(entry.needs.releases);
    }
  }

  /** @param {string} id */
  function showProgress(id) {
    const entry = entryFor(current.params[0]);
    if (entry && live?.overview) redrawRelease(live.overview, overview(entry, hub?.counts.links?.guardian), id);
  }

  /**
   * On a phone, the page's title opens a sheet of the product's other pages.
   * @param {string} route
   * @param {string} name
   * @param {string} currentId
   */
  const pagesButton = (route, name, currentId) =>
    h(
      "button",
      {
        type: "button",
        class: "page-picker",
        "aria-haspopup": "dialog",
        "aria-label": `${name} pages`,
        onclick: () => {
          const entry = entryFor(route);
          if (!entry) return;
          openSheet(name, () => [
            h(
              "nav",
              { class: "sheet-list", "aria-label": `${name} pages` },
              countedPages(route, entry.product).map(page =>
                h(
                  "a",
                  {
                    class: "cs-nav-item",
                    href: `/${route}${page.id ? `/${page.id}` : ""}`,
                    "data-link": "",
                    ...(page.id === currentId && { "aria-current": "page" }),
                  },
                  h("span", { class: "cs-nav-text" }, page.title),
                  badges(page, page.meaning),
                ),
              ),
            ),
          ]);
        },
      },
      icon("m6 9 6 6 6-6"),
    );

  const first = load();
  first.catch(error => {
    if (alive) replace(root, failure(error.message));
  });
  const stop = onRefresh(() => first.then(load, load));
  const stopProgress = onProgress(showProgress);

  return {
    update(next) {
      const sameView = inner && keyOf(next) === inner.key;
      current = next;
      if (sameView && inner) inner.page.update({ ...next, params: next.params.slice(2) });
      else draw();
    },
    destroy() {
      alive = false;
      stop();
      stopProgress();
      inner?.page.destroy();
    },
  };
}
