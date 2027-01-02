import { getCounts } from "./api.js";
import { productIcon, REPOSITORY_ICON } from "./components.js";
import { expandIcon, h, icon } from "./dom.js";
import { flock } from "./flock.js";
import { onRefresh, redraw, retrySoon, updatedStamp } from "./live.js";
import { markIcon, markSprite } from "./mark.js";
import { badges, countBadge, countedPages, totalOf } from "./nav-counts.js";
import { inSidebarOrder } from "./nav-order.js";
import { OTHER_REPOSITORIES } from "./products/pages.js";
import { progressAnnouncer } from "./release-progress.js";
import { signedOutNotice } from "./signed-out.js";

const AWAY_ICON = ["M8 16 16.5 7.5", "M9 7h8v8"];
const MENU_ICON = ["M4 7h16", "M4 12h16", "M4 17h16"];
const SETTINGS_ICON = [
  "M10.1 5.3L10.4 2.5L13.6 2.5L13.9 5.3L15.5 5.9L17.5 4.2L19.8 6.5L18.1 8.5L18.7 10.1L21.5 10.4L21.5 13.6L18.7 13.9L18.1 15.5L19.8 17.5L17.5 19.8L15.5 18.1L13.9 18.7L13.6 21.5L10.4 21.5L10.1 18.7L8.5 18.1L6.5 19.8L4.2 17.5L5.9 15.5L5.3 13.9L2.5 13.6L2.5 10.4L5.3 10.1L5.9 8.5L4.2 6.5L6.5 4.2L8.5 5.9z",
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
];

/**
 * @typedef {import("./nav-counts.js").NavPage} NavPage
 * @typedef {import("./nav-counts.js").NavCounts} NavCounts
 * @typedef {NavCounts & { slug: string, route: string, name: string, colour: string, icon: string | null, pages: NavPage[] }} NavProduct
 * @typedef {{ links: { guardian?: string, coraxia?: string }, products: NavProduct[], counts: { home: NavCounts, other: number } }} ShellState
 */

/** @type {ShellState} */
const EMPTY = { links: {}, products: [], counts: { home: totalOf([]), other: 0 } };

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
      ...totalOf(pages),
    };
  });
  const other = counts.noProductRepositoriesFailing?.length ?? 0;
  const home = totalOf(products);
  return {
    links: counts.links ?? {},
    products: inSidebarOrder(products),
    counts: {
      home: { ...home, needs: home.needs + other, unread: 0 },
      other,
    },
  };
}

/**
 * Builds the Core Suite shell: the top bar over the left navigation and the main area pages render into.
 * @param {ShellState} [initial]
 * @returns {{ root: HTMLElement, main: HTMLElement, update: (state: ShellState) => void, highlight: (path: string, options?: { passing?: boolean }) => void }}
 */
export function renderShell(initial = EMPTY) {
  let state = initial;
  let path = "/";
  let arrived = false;
  /** @type {Set<string>} the routes of the products open in the sidebar */
  const opened = new Set();
  const nav = h("nav", { class: "cs-nav cs-wide", id: "main-nav", "aria-label": "Main", tabindex: "-1" });
  const main = h("main", { class: "cs-main", id: "main", tabindex: "-1" });
  const notice = signedOutNotice(main);
  const body = h("div", { class: "cs-body" }, nav, h("div", { class: "content" }, notice.root, main));
  const menu = h(
    "button",
    {
      class: "cs-menu",
      type: "button",
      "aria-label": "Menu",
      "aria-expanded": "false",
      "aria-controls": "main-nav",
      onclick: () => openMenu(!body.hasAttribute("data-nav-open")),
    },
    icon(...MENU_ICON),
  );
  const homeLink = (/** @type {string} */ name, /** @type {import("./dom.js").Child[]} */ ...children) =>
    h("a", { class: name, href: "/", "data-link": "", "aria-label": "Engage home" }, ...children);
  const homes = [homeLink("cs-home", "Engage"), homeLink("cs-brand", markIcon("e"), "Engage")];
  const root = h(
    "div",
    { class: "cs-app" },
    h("header", { class: "cs-topbar" }, flock(), menu, homes, h("div", { class: "cs-topbar-end" }, updatedStamp())),
    body,
  );

  /** Shows or hides the navigation on a phone, where it takes the page's place. @param {boolean} open */
  function openMenu(open) {
    menu.setAttribute("aria-expanded", String(open));
    body.toggleAttribute("data-nav-open", open);
  }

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

  const withIcon = (/** @type {string[]} */ paths, /** @type {string} */ name) => [
    h("span", { class: "nav-icon" }, icon(...paths)),
    h("span", { class: "cs-nav-text" }, name),
  ];

  const routeOf = (/** @type {string} */ address) => address.split("/")[1] ?? "";

  /**
   * Opens or closes a product in place, so its button keeps the focus and its chevron turns.
   * @param {string} slug
   * @param {HTMLElement} toggle
   */
  function toggleProduct(slug, toggle) {
    const product = state.products.find(candidate => candidate.slug === slug);
    const row = toggle.parentElement;
    if (!product || !row) return;
    if (!opened.delete(product.route)) opened.add(product.route);
    const next = branch(product);
    toggle.setAttribute("aria-expanded", String(opened.has(product.route)));
    row.firstElementChild?.replaceWith(/** @type {Element} */ (next.querySelector(".cs-nav-item")));
    row.nextElementSibling?.replaceWith(/** @type {Element} */ (next.lastElementChild));
  }

  /** @param {NavProduct} product */
  function branch(product) {
    const { slug, route, name, pages } = product;
    const base = `/${encodeURIComponent(route)}`;
    const here = routeOf(path) === route;
    const open = opened.has(route);
    const page = path.split("/")[2] ?? "";
    const overview = item(
      base,
      here && !open,
      productIcon(product, 16),
      h("span", { class: "cs-nav-text" }, name),
      open ? null : badges(product),
    );
    overview.addEventListener("click", event => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) opened.add(route);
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
          expandIcon(),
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
            badges(entry),
          ),
        ),
      ),
    );
  }

  function draw() {
    redraw(nav, [
      item("/", path === "/", h("span", { class: "cs-nav-text" }, "Home"), badges(state.counts.home)),
      state === EMPTY && h("p", { class: "nav-loading muted", role: "status" }, "Loading…"),
      state.products.map(branch),
      item(
        OTHER_REPOSITORIES,
        path === OTHER_REPOSITORIES,
        ...withIcon(REPOSITORY_ICON, "Other repositories"),
        countBadge(state.counts.other, "failing"),
      ),
      h(
        "div",
        { class: "nav-foot" },
        item("/settings", path === "/settings", ...withIcon(SETTINGS_ICON, "Settings")),
        state.links.guardian &&
          h("a", { class: "cs-nav-item", href: state.links.guardian }, ...withIcon(AWAY_ICON, "Guardian")),
      ),
    ]);
  }

  draw();
  return {
    root,
    main,
    update(next) {
      state = next;
      draw();
    },
    highlight(next, { passing = false } = {}) {
      if (arrived && routeOf(next) !== routeOf(path)) opened.add(routeOf(next));
      arrived ||= !passing;
      path = next;
      const wasHidden = !main.checkVisibility();
      openMenu(false);
      if (wasHidden && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
      if (wasHidden || path === "/") window.scrollTo(0, 0);
      for (const home of homes) mark(home, path === "/");
      draw();
      notice.word();
    },
  };
}

/**
 * Mounts the shell into `#app` and fills the navigation and tool links from the counts.
 * @returns {{ main: HTMLElement, highlight: (path: string, options?: { passing?: boolean }) => void }}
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
  load().catch(retrySoon);
  onRefresh(load);
  return { main: shell.main, highlight: shell.highlight };
}
