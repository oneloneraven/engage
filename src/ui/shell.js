import { getCounts } from "./api.js";
import { productIcon } from "./components.js";
import { h, icon } from "./dom.js";
import { guardianStatus } from "./format.js";
import { onRefresh, redraw } from "./live.js";
import { markSprite } from "./mark.js";
import { renderSearch } from "./search-box.js";
import { markIcon, renderSwitcher } from "./switcher.js";

const MENU_ICON = ["M4 7h16", "M4 12h16", "M4 17h16"];
const UNHEALTHY = ["failing", "degraded"];

/**
 * @typedef {{ slug: string, route: string, name: string, colour: string, icon: string | null, needs: number }} NavProduct
 * @typedef {import("./format.js").GuardianState} GuardianState
 * @typedef {{ links: { guardian?: string, coraxia?: string }, products: NavProduct[], counts: { home: number, repositories: number }, guardian: GuardianState | null }} ShellState
 */

/** @type {ShellState} */
const EMPTY = { links: {}, products: [], counts: { home: 0, repositories: 0 }, guardian: null };

/**
 * @param {import("./api.js").Counts} counts
 * @returns {ShellState}
 */
export function stateFrom(counts) {
  const products = Object.entries(counts.byProduct).map(([slug, product]) => ({
    slug,
    route: product.route ?? slug,
    name: product.name,
    colour: product.colour ?? "",
    icon: product.icon ?? null,
    needs:
      (UNHEALTHY.includes(product.signals?.health.status ?? "") ? 1 : 0) +
      (product.releasesWaiting ?? 0) +
      (product.repositoriesFailing?.length ?? 0),
  }));
  return {
    links: counts.links ?? {},
    products,
    counts: {
      home:
        products.reduce((total, product) => total + product.needs, 0) +
        (counts.noProductRepositoriesFailing?.length ?? 0),
      repositories: counts.repositoriesFailing ?? 0,
    },
    guardian:
      counts.guardianConnected === undefined
        ? null
        : {
            connected: counts.guardianConnected,
            failing: counts.repositoriesFailing ?? 0,
            total: counts.repositoriesChecked ?? 0,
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
 * @param {boolean} [danger]
 */
const countBadge = (count, meaning, danger = false) =>
  count > 0 &&
  h(
    "span",
    { class: `cs-nav-count${danger ? " cs-danger" : ""}` },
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
  const search = renderSearch();
  const nav = h("nav", { class: "cs-nav", id: "main-nav", "aria-label": "Main" });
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
    h("header", { class: "cs-topbar" }, menu, switcher.root, h("div", { class: "cs-topbar-end" }, status, search.form)),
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
   * @param {...import("./dom.js").Child} children
   */
  const item = (href, current, ...children) =>
    h("a", { class: "cs-nav-item", href, "data-link": "", ...(current && { "aria-current": "page" }) }, ...children);

  function draw() {
    const route = path.split("/")[1] ?? "";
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
      item(
        "/repositories",
        path === "/repositories",
        h("span", { class: "cs-nav-text" }, "Repositories"),
        countBadge(state.counts.repositories, "failing", true),
      ),
      item("/search", path === "/search", h("span", { class: "cs-nav-text" }, "Search")),
      state.products.length > 0 &&
        h(
          "div",
          { class: "cs-nav-group" },
          h("span", { class: "cs-nav-label" }, "Products"),
          state.products.map(product =>
            item(
              `/${encodeURIComponent(product.route)}`,
              route === product.route,
              productIcon(product, 16),
              h("span", { class: "cs-nav-text" }, product.name),
              countBadge(product.needs, "need you"),
            ),
          ),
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
    highlight(next) {
      path = next;
      setOpen(false);
      switcher.close();
      search.close();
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
