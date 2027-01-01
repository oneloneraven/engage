import { getCounts } from "./api.js";
import { productIcon } from "./components.js";
import { h, icon } from "./dom.js";
import { onRefresh, redraw, updatedStamp } from "./live.js";
import { markSprite } from "./mark.js";
import { badges, countBadge, countedPages } from "./nav-counts.js";
import { openProducts } from "./nav-open.js";
import { OTHER_REPOSITORIES } from "./products/pages.js";
import { progressAnnouncer } from "./release-progress.js";
import { renderSwitcher } from "./switcher.js";

const HOME_ICON = ["M4 11 12 4l8 7", "M6 9.5V20h12V9.5", "M10 20v-6h4v6"];
const SETTINGS_ICON = [
  "M4 7h7",
  "M15 7h5",
  "M4 17h3",
  "M11 17h9",
  "M13 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  "M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
];
const OPEN_ICON = ["m6 9 6 6 6-6"];

/**
 * @typedef {import("./nav-counts.js").NavPage} NavPage
 * @typedef {{ slug: string, route: string, name: string, colour: string, icon: string | null, pages: NavPage[], needs: number, unread: number }} NavProduct
 * @typedef {{ links: { guardian?: string, coraxia?: string }, products: NavProduct[], counts: { home: number, other: number } }} ShellState
 */

/** @type {ShellState} */
const EMPTY = { links: {}, products: [], counts: { home: 0, other: 0 } };

/**
 * @param {import("./api.js").Counts} counts
 * @returns {ShellState}
 */
export function stateFrom(counts) {
  const products = Object.entries(counts.byProduct).map(([slug, product]) => {
    const route = product.route ?? slug;
    const pages = countedPages(route, product);
    return {
      slug,
      route,
      name: product.name,
      colour: product.colour ?? "",
      icon: product.icon ?? null,
      pages,
      needs: pages.reduce((total, page) => total + page.needs, 0),
      unread: pages.reduce((total, page) => total + page.unread, 0),
    };
  });
  const other = counts.noProductRepositoriesFailing?.length ?? 0;
  return {
    links: counts.links ?? {},
    products,
    counts: {
      home: products.reduce((total, product) => total + product.needs, other),
      other,
    },
  };
}

/**
 * Builds the Core Suite shell: the top bar over the left navigation and the main area pages render into.
 * @param {ShellState} [initial]
 * @returns {{ root: HTMLElement, main: HTMLElement, update: (state: ShellState) => void, highlight: (path: string) => void }}
 */
export function renderShell(initial = EMPTY) {
  let state = initial;
  let path = "/";
  const switcher = renderSwitcher({ letter: "e", name: "Engage" });
  const opened = openProducts();
  const nav = h("nav", { class: "cs-nav cs-wide", id: "main-nav", "aria-label": "Main", tabindex: "-1" });
  const main = h("main", { class: "cs-main", id: "main", tabindex: "-1" });
  const body = h("div", { class: "cs-body" }, nav, main);
  const settings = h(
    "a",
    { class: "settings-link", href: "/settings", "data-link": "", "aria-label": "Settings", title: "Settings" },
    icon(...SETTINGS_ICON),
  );
  const home = h("a", { class: "cs-home", href: "/", "data-link": "", "aria-label": "Home" }, icon(...HOME_ICON));
  const root = h(
    "div",
    { class: "cs-app" },
    h(
      "header",
      { class: "cs-topbar" },
      home,
      switcher.root,
      h("div", { class: "cs-topbar-end" }, updatedStamp(), settings),
    ),
    body,
  );

  /** @param {HTMLElement} element @param {boolean} current */
  function mark(element, current) {
    if (current) element.setAttribute("aria-current", "page");
    else element.removeAttribute("aria-current");
  }

  /**
   * @param {string} href
   * @param {boolean} current
   * @param {...(import("./dom.js").Child | import("./dom.js").Child[])} children
   */
  const item = (href, current, ...children) =>
    h("a", { class: "cs-nav-item", href, "data-link": "", ...(current && { "aria-current": "page" }) }, ...children);

  const routeOf = (/** @type {string} */ address) => address.split("/")[1] ?? "";

  /**
   * Opens or closes a product in place, so its button keeps the focus and its chevron turns.
   * @param {string} slug
   * @param {HTMLElement} toggle
   */
  function toggleProduct(slug, toggle) {
    opened.set(slug, !opened.has(slug));
    const product = state.products.find(candidate => candidate.slug === slug);
    const row = toggle.parentElement;
    if (!product || !row) return;
    const next = branch(product);
    toggle.setAttribute("aria-expanded", String(opened.has(slug)));
    row.firstElementChild?.replaceWith(/** @type {Element} */ (next.querySelector(".cs-nav-item")));
    row.nextElementSibling?.replaceWith(/** @type {Element} */ (next.lastElementChild));
  }

  /** @param {NavProduct} product */
  function branch(product) {
    const { slug, route, name, pages } = product;
    const base = `/${encodeURIComponent(route)}`;
    const here = routeOf(path) === route;
    const open = opened.has(slug);
    const page = path.split("/")[2] ?? "";
    const overview = item(
      base,
      here && !open,
      productIcon(product, 16),
      h("span", { class: "cs-nav-text" }, name),
      open ? null : badges(product, "need you"),
    );
    overview.addEventListener("click", event => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) opened.set(slug, true);
    });
    return h(
      "div",
      { class: "cs-nav-branch", "data-product": slug },
      h(
        "div",
        { class: "cs-nav-row" },
        overview,
        h(
          "button",
          {
            class: "cs-nav-toggle",
            type: "button",
            id: `nav-toggle-${slug}`,
            "aria-label": `${name} pages`,
            "aria-expanded": String(open),
            "aria-controls": `nav-pages-${slug}`,
            onclick: event => toggleProduct(slug, event.currentTarget),
          },
          icon(...OPEN_ICON),
        ),
      ),
      h(
        "div",
        { class: "cs-nav-children", id: `nav-pages-${slug}`, hidden: !open },
        pages.map(entry =>
          item(
            entry.id ? `${base}/${entry.id}` : base,
            here && page === entry.id,
            h("span", { class: "cs-nav-text" }, entry.title),
            badges(entry, entry.meaning),
          ),
        ),
      ),
    );
  }

  /**
   * Opens the product you've arrived at. The first page of a visit leaves one you had closed as it was.
   * @param {boolean} first
   */
  function openCurrent(first) {
    const product = state.products.find(({ route }) => route === routeOf(path));
    if (product && !(first && opened.known(product.slug))) opened.set(product.slug, true);
  }

  function draw() {
    redraw(
      switcher.menu,
      switcher.items([
        { letter: "e", name: "Engage", description: "Feedback, releases and health", href: "/", internal: true },
        ...(state.links.guardian
          ? [
              {
                letter: "g",
                name: "Guardian",
                description: "Standards across every repository",
                href: state.links.guardian,
              },
            ]
          : []),
      ]),
    );
    redraw(nav, [
      item("/", path === "/", h("span", { class: "cs-nav-text" }, "Home"), countBadge(state.counts.home, "need you")),
      state === EMPTY && h("p", { class: "nav-loading muted", role: "status" }, "Loading…"),
      state.products.map(branch),
      item(
        OTHER_REPOSITORIES,
        path === OTHER_REPOSITORIES,
        h("span", { class: "cs-nav-text" }, "Other repositories"),
        countBadge(state.counts.other, "failing"),
      ),
    ]);
  }

  draw();
  return {
    root,
    main,
    update(next) {
      const first = state.products.length === 0;
      state = next;
      if (first) openCurrent(true);
      draw();
    },
    highlight(next) {
      const moved = routeOf(next) !== routeOf(path);
      path = next;
      if (moved) openCurrent(false);
      const wasHidden = !main.checkVisibility();
      body.toggleAttribute("data-nav-open", path === "/");
      if (path === "/" && !main.checkVisibility()) nav.focus();
      else if (wasHidden) {
        window.scrollTo(0, 0);
        if (!main.contains(document.activeElement)) main.focus();
      }
      switcher.close();
      mark(home, path === "/");
      mark(settings, path === "/settings");
      draw();
    },
  };
}

/**
 * Mounts the shell into `#app` and fills the navigation and tool links from the counts.
 * @returns {{ main: HTMLElement, highlight: (path: string) => void }}
 */
export function mountShell() {
  const app = /** @type {HTMLElement} */ (document.getElementById("app"));
  const shell = renderShell();
  app.append(
    h("a", { class: "skip", href: "#main" }, "Skip to content"),
    markSprite(),
    shell.root,
    progressAnnouncer(),
  );
  const load = () => getCounts().then(counts => shell.update(stateFrom(counts)));
  load().catch(() => {});
  onRefresh(load);
  return { main: shell.main, highlight: shell.highlight };
}
