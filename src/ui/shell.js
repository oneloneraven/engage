import { getCounts } from "./api.js";
import { productIcon } from "./components.js";
import { h, icon } from "./dom.js";
import { guardianStatus } from "./format.js";
import { onRefresh, redraw } from "./live.js";
import { markSprite } from "./mark.js";
import { unhealthyOf } from "./needs.js";
import { openProducts } from "./nav-open.js";
import { OTHER_REPOSITORIES, pagesFor } from "./products/pages.js";
import { PRODUCT_PAGES } from "./products/registry.js";
import { markIcon, renderSwitcher } from "./switcher.js";

const MENU_ICON = ["M4 7h16", "M4 12h16", "M4 17h16"];

const OPEN_ICON = ["m9 6 6 6-6 6"];

/**
 * `needs` is what needs you and `unread` is mail that isn't owed a reply, so a message is never in both.
 * @typedef {{ id: string, title: string, needs: number, meaning: string, unread: number }} NavPage
 * @typedef {{ slug: string, route: string, name: string, colour: string, icon: string | null, pages: NavPage[], needs: number, unread: number }} NavProduct
 * @typedef {import("./format.js").GuardianState} GuardianState
 * @typedef {{ links: { guardian?: string, coraxia?: string }, products: NavProduct[], counts: { home: number, other: number }, guardian: GuardianState | null }} ShellState
 */

/** @type {ShellState} */
const EMPTY = { links: {}, products: [], counts: { home: 0, other: 0 }, guardian: null };

/**
 * What needs you on one of a product's pages, and what the number counts.
 * @param {string} id
 * @param {import("./api.js").ProductCounts} product
 * @returns {[number, string]}
 */
function needsOn(id, product) {
  if (id === "inbox") return [product.replyOwed, "owed a reply"];
  if (id === "releases") return [product.releasesWaiting ?? 0, "waiting"];
  if (id === "health") return [unhealthyOf(product).length, "not healthy"];
  if (id === "repositories") return [product.repositoriesFailing?.length ?? 0, "failing"];
  return [0, ""];
}

/**
 * @param {import("./api.js").Counts} counts
 * @returns {ShellState}
 */
export function stateFrom(counts) {
  const products = Object.entries(counts.byProduct).map(([slug, product]) => {
    const route = product.route ?? slug;
    const pages = pagesFor(route, PRODUCT_PAGES, product).map(({ id, title }) => {
      const [needs, meaning] = needsOn(id, product);
      return { id, title, needs, meaning, unread: id === "inbox" ? (product.unread ?? 0) : 0 };
    });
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
 * @param {number} count
 * @param {string} meaning
 * @param {boolean} [quiet] for something new that doesn't need you
 */
const countBadge = (count, meaning, quiet = false) =>
  count > 0 &&
  h(
    "span",
    { class: `cs-nav-count${quiet ? " cs-quiet" : ""}` },
    String(count),
    h("span", { class: "visually-hidden" }, ` ${meaning}`),
  );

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
  const menu = h(
    "button",
    {
      class: "cs-menu",
      type: "button",
      "aria-label": "Menu",
      "aria-expanded": "false",
      "aria-controls": "main-nav",
      onclick: () => setOpen(menu.getAttribute("aria-expanded") !== "true"),
    },
    icon(...MENU_ICON),
  );
  const root = h(
    "div",
    { class: "cs-app" },
    h("header", { class: "cs-topbar" }, menu, switcher.root, h("div", { class: "cs-topbar-end" }, status)),
    body,
  );

  /** @param {boolean} open */
  function setOpen(open) {
    menu.setAttribute("aria-expanded", String(open));
    body.toggleAttribute("data-nav-open", open);
  }

  /**
   * @param {string} href
   * @param {boolean} current
   * @param {...(import("./dom.js").Child | import("./dom.js").Child[])} children
   */
  const item = (href, current, ...children) =>
    h("a", { class: "cs-nav-item", href, "data-link": "", ...(current && { "aria-current": "page" }) }, ...children);

  const routeOf = (/** @type {string} */ address) => address.split("/")[1] ?? "";

  /** @param {{ needs: number, unread: number }} counts @param {string} meaning */
  const badges = ({ needs, unread }, meaning) => [countBadge(needs, meaning), countBadge(unread, "unread", true)];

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
      setOpen(false);
      switcher.close();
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
