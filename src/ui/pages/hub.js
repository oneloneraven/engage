import { getCounts, getItem, getRelease } from "../api.js";
import { healthPill } from "../components.js";
import { failure, h, loading, replace } from "../dom.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";
import { loadHub } from "../needs.js";
import { navigate } from "../router.js";
import { inboxPage } from "./inbox.js";
import { junkPage } from "./junk.js";
import { overview } from "./overview.js";
import { releasesPage } from "./releases.js";
import { pagesFor } from "../products/pages.js";
import { PRODUCT_PAGES } from "../products/registry.js";
import { healthPage, usagePage } from "./signals.js";

/**
 * @typedef {import("../api.js").ProductCounts & { slug: string, route: string }} HubProduct
 */

/** The foundation pages that refresh themselves, so the header can say when they last did. */
const REFRESHED = ["", "inbox", "releases", "health", "usage"];

/**
 * The page for a route nobody has, inside the frame.
 * @param {HTMLElement} container
 */
function notFound(container) {
  document.title = "Not found – Engage";
  replace(
    container,
    h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Not found")),
    h("p", { class: "empty" }, "That page doesn't exist. ", h("a", { href: "/", "data-link": "" }, "Go to Home"), "."),
  );
}

/**
 * A product's hub at `/<route>` and `/<route>/<page>[/<item id>]`: its name, its tabs, and the page underneath.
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
    const pages = pagesFor(route, PRODUCT_PAGES);
    const page = pages.find(candidate => candidate.id === pageId);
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
    const menu = h("details", { class: "hub-menu" }, h("summary", null, page.title));
    menu.append(
      h(
        "ul",
        null,
        pages.map(candidate =>
          h(
            "li",
            null,
            h(
              "a",
              {
                href: href(candidate.id),
                "data-link": "",
                ...(candidate === page && { "aria-current": "page" }),
              },
              candidate.title,
            ),
          ),
        ),
      ),
    );
    menu.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest("a")) menu.open = false;
    });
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
          "h1",
          { class: "cs-title" },
          h("span", { class: "cs-swatch", "data-colour": product.colour ?? "", "aria-hidden": "true" }),
          product.name,
        ),
        health,
        updatedStamp(),
      ),
      h(
        "nav",
        { class: "cs-tabs", "aria-label": `${product.name} pages` },
        pages.map(candidate =>
          h(
            "a",
            {
              class: "cs-tab",
              href: href(candidate.id),
              "data-link": "",
              ...(candidate === page && { "aria-current": "page" }),
            },
            candidate.title,
          ),
        ),
      ),
      menu,
      body,
    );
    const base = href(page.id);
    const subContext = { ...current, params: current.params.slice(2) };
    const named = { slug: product.slug, name: product.name, route, colour: product.colour ?? "" };
    if (page.id === "") {
      document.title = `${product.name} – Engage`;
      body.append(...overview(entry));
      live.overview = body;
      inner = null;
    } else if (page.mount) {
      document.title = `${page.title} – ${product.name} – Engage`;
      inner = { key: keyOf(current), page: page.mount(body, { product: named }) };
    } else if (page.id === "releases") {
      inner = { key: keyOf(current), page: releasesPage(body, subContext, { product: named, base }) };
    } else if (page.id === "health") {
      inner = { key: keyOf(current), page: healthPage(body, { product: named }) };
    } else if (page.id === "usage") {
      inner = { key: keyOf(current), page: usagePage(body, subContext, { product: named }) };
    } else if (current.query.get("state") === "junk") {
      inner = { key: keyOf(current), page: junkPage(body, { product, base }) };
    } else {
      inner = {
        key: keyOf(current),
        page: inboxPage(body, subContext, {
          product: { slug: product.slug, name: product.name, colour: product.colour ?? "", new: product.new },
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
    if (live.overview) redraw(live.overview, overview(entry));
  }

  const first = load();
  first.catch(error => {
    if (alive) replace(root, failure(error.message));
  });
  const stop = onRefresh(() => first.then(load, load));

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
      inner?.page.destroy();
    },
  };
}

/**
 * `/items/<id>` from Discord pings and older links: sends you to the item in its product's inbox.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function itemRedirectPage(container, context) {
  container.append(loading("Opening the item…"));
  let alive = true;
  const [id] = context.params;
  Promise.all([getItem(id), getCounts()])
    .then(([item, counts]) => {
      if (!alive) return;
      const route = counts.byProduct[item.product]?.route ?? item.product;
      const reply = context.query.has("reply") ? "?reply" : "";
      navigate(`/${encodeURIComponent(route)}/inbox/${encodeURIComponent(id)}${reply}`, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * The old `/inbox`: a product's filters go to that product's inbox, and anything else to search.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function inboxRedirectPage(container, context) {
  container.append(loading());
  let alive = true;
  const query = new URLSearchParams(context.query);
  const slug = query.get("product");
  query.delete("product");
  query.delete("search");
  getCounts()
    .then(counts => {
      if (!alive) return;
      const route = slug ? (counts.byProduct[slug]?.route ?? null) : null;
      const rest = query.size ? `?${query}` : "";
      navigate(route ? `/${encodeURIComponent(route)}/inbox${rest}` : `/search${rest}`, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * `/releases/<id>` from Discord pings and older links: sends you to the release in its product's hub.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @returns {import("../router.js").Page}
 */
export function releaseRedirectPage(container, context) {
  container.append(loading("Opening the release…"));
  let alive = true;
  const [id] = context.params;
  Promise.all([getRelease(id), getCounts()])
    .then(([{ release }, counts]) => {
      if (!alive) return;
      const route = counts.byProduct[release.product]?.route ?? release.product;
      navigate(`/${encodeURIComponent(route)}/releases/${encodeURIComponent(id)}`, { replace: true });
    })
    .catch(error => {
      if (alive) replace(container, failure(error.message));
    });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}

/**
 * The old `/releases`: releases live in each product's hub now, and Home shows every one waiting.
 * @returns {import("../router.js").Page}
 */
export function releasesRedirectPage() {
  queueMicrotask(() => navigate("/", { replace: true }));
  return { update() {}, destroy() {} };
}
