import { getCounts, listItems } from "../api.js";
import { emptyState, failure, guarded, h, icon, prefersReducedMotion, replace } from "../dom.js";
import { dayGroup } from "../format.js";
import { onRefresh } from "../live.js";
import { messageRow } from "../message-row.js";
import { countBadge } from "../nav-counts.js";
import { navigate } from "../router.js";
import { mountItem } from "./item.js";

const STATES = [
  ["", "Active"],
  ["new", "New"],
  ["open", "Open"],
  ["reply-owed", "Reply owed"],
  ["starred", "Starred"],
  ["archived", "Archived"],
  ["all", "Everything"],
];
const KINDS = [
  ["", "Any kind"],
  ["issue", "Issue reports"],
  ["feedback", "Feedback"],
  ["email", "Emails"],
];
const TARGET_ROWS = 25;
const SEARCH_DELAY_MS = 250;
const FADE_MS = 150;
const FILTER_NAMES = ["kind", "state", "q"];
const CHIP_STATES = ["", "reply-owed"];
const FILTER_ICON = ["M4 6h16", "M7 12h10", "M10 18h4"];

/**
 * @param {URLSearchParams} query
 * @returns {Record<string, string>}
 */
function filtersFrom(query) {
  return Object.fromEntries(FILTER_NAMES.map(name => [name, query.get(name) ?? ""]));
}

/** @param {Record<string, string>} filters */
function queryString(filters) {
  const query = new URLSearchParams();
  for (const name of FILTER_NAMES) if (filters[name]) query.set(name, filters[name]);
  return query.size > 0 ? `?${query}` : "";
}

/**
 * @param {string} name
 * @param {string} label
 * @param {string[][]} options
 */
function field(name, label, options) {
  const id = `filter-${name}`;
  const element = h("select", { id, name, class: "cs-input" });
  setOptions(element, options);
  return {
    element,
    wrapper: h("div", { class: "cs-field" }, h("label", { class: "cs-label", for: id }, label), element),
  };
}

/**
 * @param {HTMLSelectElement} element
 * @param {string[][]} options
 */
function setOptions(element, options) {
  const value = element.value;
  element.replaceChildren(...options.map(([optionValue, text]) => h("option", { value: optionValue }, text)));
  element.value = value;
}

/**
 * @typedef {{ slug: string, name: string, colour: string, new: number, replyOwed: number }} InboxProduct
 */

/**
 * One product's inbox, at `base` (its list) and `base/<item id>` (an open item).
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context
 * @param {{ product: InboxProduct, base: string }} options
 * @returns {import("../router.js").Page}
 */
export function inboxPage(container, context, { product, base }) {
  document.title = `Inbox – ${product.name} – Engage`;
  let filters = filtersFrom(context.query);
  /** @type {string | null} */
  let itemId = context.params[0] || null;
  let openReply = context.query.has("reply");
  /** @type {string | null} */
  let cursor = null;
  let alive = true;
  let loadCount = 0;
  let shown = "";
  /** @type {Map<string, HTMLElement>} */
  const rows = new Map();
  /** @type {{ destroy: () => void } | null} */
  let itemPane = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let searchTimer;
  const newCount = product.new;
  let owed = product.replyOwed;

  const title = h("h2", { class: "visually-hidden" }, "Inbox");
  const list = h("div", { class: "days" });
  const listStatus = h("div", { class: "status" });
  const more = h("button", { type: "button", class: "cs-button more", hidden: true }, "Show more");
  const filterForm = h("form", { class: "filters", role: "search", "aria-label": "Filter the inbox" });
  const detail = h("section", { class: "detail-pane", "aria-label": "Item" });
  const split = h(
    "div",
    { class: "split" },
    h(
      "section",
      { class: "list-pane", "aria-label": "Items" },
      title,
      filterForm,
      h("div", { class: "list-scroll" }, listStatus, list, more),
    ),
    detail,
  );
  container.append(split);

  /** @param {Record<string, string> | undefined} [next] */
  function urlFor(next = filters, id = itemId) {
    return `${base}${id ? `/${encodeURIComponent(id)}` : ""}${queryString(next)}`;
  }

  /** @param {{ archivedAt: string | null }} item */
  const visible = item => filters.state !== "" || filters.q !== "" || item.archivedAt === null;

  /** @param {import("../api.js").ItemSummary} item */
  const rowFor = item =>
    h(
      "li",
      {
        "data-id": item.id,
        "data-day": dayGroup(item.lastActivityAt),
        ...(item.readAt === null && item.archivedAt === null && { "data-unread": "true" }),
      },
      messageRow(item, { href: urlFor(filters, item.id), isCurrent: item.id === itemId }),
    );

  const shownRows = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll("li")]);

  /** Lays the rows out under the day each belongs to. @param {HTMLElement[]} ordered */
  function layOut(ordered) {
    /** @type {{ day: string, rows: HTMLElement[] }[]} */
    const days = [];
    for (const li of ordered) {
      const day = li.dataset.day ?? "";
      if (days.at(-1)?.day !== day) days.push({ day, rows: [] });
      days.at(-1)?.rows.push(li);
    }
    replace(
      list,
      ...days.map(({ day, rows: group }) =>
        h("section", { "aria-label": day }, h("h3", { class: "day" }, day), h("ul", { class: "rows" }, group)),
      ),
    );
  }

  /** @param {import("../api.js").ItemSummary[]} items */
  function reconcile(items) {
    const wanted = new Set(items.map(item => item.id));
    /** @type {HTMLElement[]} */
    const ordered = items.map(item => {
      const fresh = rowFor(item);
      rows.set(item.id, fresh);
      return fresh;
    });
    /** @type {[number, Element][]} */
    const leaving = [];
    shownRows().forEach((child, index) => {
      const id = child.getAttribute("data-id") ?? "";
      if (wanted.has(id) || child.classList.contains("leaving")) return;
      child.classList.add("leaving");
      rows.delete(id);
      leaving.push([index, child]);
      setTimeout(
        () => {
          const group = child.closest("section");
          child.remove();
          if (group && !group.querySelector("li")) group.remove();
        },
        prefersReducedMotion() ? 0 : FADE_MS,
      );
    });
    for (const [index, child] of leaving)
      ordered.splice(Math.min(index, ordered.length), 0, /** @type {HTMLElement} */ (child));
    layOut(ordered);
  }

  /**
   * @param {number} target
   * @param {string | null} from
   */
  async function fetchRows(target, from) {
    const params = { product: product.slug, kind: filters.kind, q: filters.q };
    const state = filters.state === "all" ? undefined : filters.state || undefined;
    /** @type {import("../api.js").ItemSummary[]} */
    const collected = [];
    let next = from;
    do {
      const page = await listItems({ ...params, state, cursor: next ?? undefined });
      collected.push(...page.items.filter(visible));
      next = page.next;
    } while (next && collected.length < target);
    return { collected, next };
  }

  /** @param {Awaited<ReturnType<typeof fetchRows>>} result */
  function show(result) {
    shown = JSON.stringify(result);
    cursor = result.next;
    reconcile(result.collected);
    more.hidden = cursor === null;
    replace(
      listStatus,
      result.collected.length === 0 &&
        emptyState(
          filters.state || filters.q || filters.kind
            ? "Nothing matches those filters."
            : "Nothing in the inbox. New feedback lands here and sends a notification.",
        ),
    );
  }

  /** Brings the count on Reply owed up to date. The list doesn't depend on it, so a failure leaves the last one. */
  async function countOwed() {
    try {
      const counts = await getCounts();
      if (!alive) return;
      owed = counts.byProduct[product.slug]?.replyOwed ?? 0;
      drawChips();
    } catch {}
  }

  async function load() {
    const ticket = ++loadCount;
    listStatus.replaceChildren();
    try {
      const result = await fetchRows(Math.max(TARGET_ROWS, rows.size), null);
      if (!alive || ticket !== loadCount) return;
      show(result);
    } catch (error) {
      if (alive && ticket === loadCount) replace(listStatus, failure(/** @type {Error} */ (error).message));
    }
  }

  /** Brings the list up to date when it changed, keeping focus on the same message. A load started meanwhile wins. */
  async function refresh() {
    const ticket = loadCount;
    countOwed();
    const result = await fetchRows(Math.max(TARGET_ROWS, rows.size), null);
    if (!alive || ticket !== loadCount || JSON.stringify(result) === shown) return;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && list.contains(active) ? active.closest("li")?.dataset.id : null;
    show(result);
    if (focused) rows.get(focused)?.querySelector("a")?.focus({ preventScroll: true });
  }

  guarded(more, async () => {
    if (!cursor) return;
    const ticket = loadCount;
    try {
      const result = await fetchRows(TARGET_ROWS, cursor);
      if (!alive || ticket !== loadCount) return;
      cursor = result.next;
      const added = result.collected
        .filter(item => !rows.has(item.id))
        .map(item => {
          const fresh = rowFor(item);
          rows.set(item.id, fresh);
          return fresh;
        });
      layOut([...shownRows(), ...added]);
      more.hidden = cursor === null;
    } catch (error) {
      replace(listStatus, failure(/** @type {Error} */ (error).message));
    }
  });

  /** @param {Record<string, string>} patch */
  function setFilters(patch) {
    filters = { ...filters, ...patch };
    navigate(urlFor(), { replace: true });
    syncFilters();
    load();
  }

  /** @param {string} name @param {string} value */
  const setFilter = (name, value) => setFilters({ [name]: value });

  const kindField = field("kind", "Kind", KINDS);
  const stateField = field("state", "Show", STATES);
  const search = h("input", { id: "filter-q", name: "q", type: "search", autocomplete: "off", class: "cs-input" });
  const controls = { kind: kindField.element, state: stateField.element, q: search };
  for (const [name, control] of Object.entries(controls)) {
    if (name === "q") continue;
    control.addEventListener("change", () => setFilter(name, control.value));
  }
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => setFilter("q", search.value.trim()), SEARCH_DELAY_MS);
  });
  filterForm.addEventListener("submit", event => event.preventDefault());

  const chips = h("div", { class: "views", role: "group", "aria-label": "Show" });
  const moreFilters = h(
    "div",
    { id: "more-filters", class: "more-filters", hidden: true },
    kindField.wrapper,
    stateField.wrapper,
  );
  const moreToggle = h(
    "button",
    {
      type: "button",
      class: "cs-button cs-quiet icon-button",
      title: "More filters",
      "aria-expanded": "false",
      "aria-controls": "more-filters",
    },
    icon(...FILTER_ICON),
    h("span", { class: "visually-hidden" }, "More filters"),
  );
  moreToggle.addEventListener("click", () => {
    const open = moreFilters.hidden;
    moreFilters.hidden = !open;
    moreToggle.setAttribute("aria-expanded", String(open));
  });
  filterForm.append(
    h(
      "div",
      { class: "search-row" },
      h(
        "div",
        { class: "cs-field" },
        h("label", { class: "visually-hidden", for: "filter-q" }, "Search messages"),
        search,
      ),
      moreToggle,
    ),
    chips,
    moreFilters,
  );
  search.placeholder = "Search messages";

  /**
   * @param {string} name
   * @param {import("../dom.js").Child[]} label
   * @param {boolean} pressed
   * @param {() => void} onPress
   */
  function chip(name, label, pressed, onPress) {
    const button = h("button", { type: "button", "data-view": name, "aria-pressed": String(pressed) }, ...label);
    button.addEventListener("click", onPress);
    return button;
  }

  function drawChips() {
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && chips.contains(active) ? active.dataset.view : null;
    replace(
      chips,
      chip("all", ["All"], !filters.state, () => setFilters({ state: "" })),
      chip("owed", ["Reply owed", countBadge(owed, "waiting")], filters.state === "reply-owed", () =>
        setFilter("state", filters.state === "reply-owed" ? "" : "reply-owed"),
      ),
      chip("junk", ["Junk"], false, () => navigate(`${base}?state=junk`)),
    );
    if (focused) /** @type {HTMLElement | null} */ (chips.querySelector(`[data-view="${focused}"]`))?.focus();
  }

  function syncFilters() {
    for (const [name, control] of Object.entries(controls)) {
      if (control.value !== filters[name]) control.value = filters[name];
    }
    if (filters.kind || !CHIP_STATES.includes(filters.state)) {
      moreFilters.hidden = false;
      moreToggle.setAttribute("aria-expanded", "true");
    }
    drawChips();
  }
  syncFilters();

  function drawItem() {
    split.classList.toggle("has-item", itemId !== null);
    itemPane?.destroy();
    itemPane = null;
    if (itemId === null) {
      replace(
        detail,
        h(
          "div",
          { class: "empty-pane" },
          emptyState(
            newCount > 0
              ? `${newCount} new ${newCount === 1 ? "message is" : "messages are"} waiting. Pick one from the list to read it.`
              : "Pick a message from the list to read it.",
          ),
        ),
      );
      return;
    }
    itemPane = mountItem(detail, itemId, {
      backHref: urlFor(filters, null),
      openReply,
      onChanged: () => {
        load();
        countOwed();
      },
      onGone: () => {
        navigate(urlFor(filters, null), { replace: true });
        load();
      },
    });
  }

  drawItem();
  load();
  const stop = onRefresh(refresh);
  if (context.query.has("search")) search.focus();

  return {
    update(next) {
      const nextId = next.params[0] || null;
      openReply = next.query.has("reply");
      const nextFilters = filtersFrom(next.query);
      const filtersChanged = FILTER_NAMES.some(name => nextFilters[name] !== filters[name]);
      const itemChanged = nextId !== itemId;
      filters = nextFilters;
      itemId = nextId;
      if (itemChanged) {
        for (const [id, li] of rows) {
          if (id === itemId) li.querySelector("a")?.setAttribute("aria-current", "true");
          else li.querySelector("a")?.removeAttribute("aria-current");
        }
        drawItem();
      }
      if (filtersChanged) {
        syncFilters();
        load();
      }
    },
    destroy() {
      alive = false;
      stop();
      clearTimeout(searchTimer);
      itemPane?.destroy();
    },
  };
}
