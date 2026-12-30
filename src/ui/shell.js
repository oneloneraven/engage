import { getCounts } from "./api.js";
import { productIcon } from "./components.js";
import { h, icon } from "./dom.js";
import { guardianStatus } from "./format.js";
import { onRefresh, redraw } from "./live.js";
import { markSprite } from "./mark.js";
import { badges, countBadge, countedPages } from "./nav-counts.js";
import { openProducts } from "./nav-open.js";
import { OTHER_REPOSITORIES } from "./products/pages.js";
import { markIcon, renderSwitcher } from "./switcher.js";

const HOME_ICON = ["M4 11 12 4l8 7", "M6 9.5V20h12V9.5", "M10 20v-6h4v6"];
const PRODUCTS_ICON = ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"];
const BELL_ICON = ["M6 9.5a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5", "M10 20h4"];
const OPEN_ICON = ["m9 6 6 6-6 6"];

/**
 * @typedef {import("./nav-counts.js").NavPage} NavPage
 * @typedef {{ slug: string, route: string, name: string, colour: string, icon: string | null, pages: NavPage[], needs: number, unread: number }} NavProduct
 * @typedef {import("./format.js").GuardianState} GuardianState
 * @typedef {{ links: { guardian?: string, coraxia?: string }, products: NavProduct[], counts: { home: number, other: number }, guardian: GuardianState | null }} ShellState
 */

/** @type {ShellState} */
const EMPTY = { links: {}, products: [], counts: { home: 0, other: 0 }, guardian: null };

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
    guardian:
      counts.guardianConnected === undefined
        ? null
        : {
            connected: counts.guardianConnected,
            failing: counts.repositoriesFailing ?? 0,
            total: counts.repositoriesChecked ?? 0,
            stale: counts.guardianStale ?? false,
          },
  };
}

/**
 * Guardian's state in the top bar, linking to Guardian when its address is configured.
 * @param {GuardianState} guardian
 * @param {string | undefined} href
 */
function statusLine(guardian, href) {
  const { text, short, tone } = guardianStatus(guardian);
  return h(
    href ? "a" : "span",
    { class: "cs-topbar-status", ...(href && { href }) },
    markIcon("g", true),
    h("span", { class: `cs-dot${tone ? ` cs-dot-${tone}` : ""}`, "aria-hidden": "true" }),
    h("span", { class: "cs-topbar-status-text" }, text),
    h("span", { class: "cs-topbar-status-short", "aria-hidden": "true" }, short),
  );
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
  const status = h("div", { class: "status-slot" });
  const opened = openProducts();
  const nav = h("nav", { class: "cs-nav cs-wide", id: "main-nav", "aria-label": "Main" });
  const main = h("main", { class: "cs-main", id: "main", tabindex: "-1" });
  const body = h("div", { class: "cs-body" }, nav, main);
  const products = h(
    "button",
    {
      class: "phone-tab",
      type: "button",
      id: "phone-products",
      "aria-expanded": "false",
      "aria-controls": "main-nav",
      onclick: () => setOpen(products.getAttribute("aria-expanded") !== "true"),
    },
    icon(...PRODUCTS_ICON),
    "Products",
  );
  const bell = h(
    "a",
    { class: "bell", href: "/notifications", "data-link": "", "aria-label": "Notifications", title: "Notifications" },
    icon(...BELL_ICON),
  );
  const home = h("a", { class: "phone-tab", href: "/", "data-link": "" });
  const root = h(
    "div",
    { class: "cs-app" },
    h("header", { class: "cs-topbar" }, switcher.root, h("div", { class: "cs-topbar-end" }, status, bell)),
    body,
    h("nav", { class: "phone-bar", "aria-label": "Home and products" }, home, products),
  );
  let leftAt = 0;

  /**
   * On a phone, shows the list of products in place of the page. Closing it goes back to where the page was scrolled.
   * @param {boolean} open
   */
  function setOpen(open) {
    if (body.hasAttribute("data-nav-open") === open) return;
    if (open) leftAt = window.scrollY;
    products.setAttribute("aria-expanded", String(open));
    body.toggleAttribute("data-nav-open", open);
    window.scrollTo(0, open ? 0 : leftAt);
    drawHome();
  }

  function drawHome() {
    const current = path === "/" && !body.hasAttribute("data-nav-open");
    if (current) home.setAttribute("aria-current", "page");
    else home.removeAttribute("aria-current");
    redraw(home, [icon(...HOME_ICON), "Home", countBadge(state.counts.home, "need you")]);
  }

  /**
   * @param {string} href
   * @param {boolean} current
   * @param {...(import("./dom.js").Child | import("./dom.js").Child[])} children
   */
  const item = (href, current, ...children) =>
    h("a", { class: "cs-nav-item", href, "data-link": "", ...(current && { "aria-current": "page" }) }, ...children);

  const routeOf = (/** @type {string} */ address) => address.split("/")[1] ?? "";

  /** @param {NavProduct} product @param {boolean} open */
  function setProduct({ slug }, open) {
    opened.set(slug, open);
    draw();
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
        h(
          "button",
          {
            class: "cs-nav-toggle",
            type: "button",
            id: `nav-toggle-${slug}`,
            "aria-label": `${name} pages`,
            "aria-expanded": String(open),
            "aria-controls": `nav-pages-${slug}`,
            onclick: () => setProduct(product, !opened.has(slug)),
          },
          icon(...OPEN_ICON),
        ),
        overview,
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
    drawHome();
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
    redraw(status, state.guardian ? [statusLine(state.guardian, state.links.guardian)] : []);
    redraw(nav, [
      item("/", path === "/", h("span", { class: "cs-nav-text" }, "Home"), countBadge(state.counts.home, "need you")),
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
      if (body.hasAttribute("data-nav-open")) {
        leftAt = 0;
        setOpen(false);
      }
      switcher.close();
      if (path === "/notifications") bell.setAttribute("aria-current", "page");
      else bell.removeAttribute("aria-current");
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
  app.append(h("a", { class: "skip", href: "#main" }, "Skip to content"), markSprite(), shell.root);
  const load = () => getCounts().then(counts => shell.update(stateFrom(counts)));
  load().catch(() => {});
  onRefresh(load);
  return { main: shell.main, highlight: shell.highlight };
}
