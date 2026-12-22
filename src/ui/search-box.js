import { h, icon } from "./dom.js";
import { navigate } from "./router.js";

const SEARCH_ICON = ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "m20 20-3.5-3.5"];

/**
 * The top bar's search. On a phone only its button shows, and it opens the field across the bar.
 * @returns {{ form: HTMLFormElement, close: () => void }}
 */
export function renderSearch() {
  const input = h("input", {
    type: "search",
    id: "topbar-search",
    name: "q",
    "aria-label": "Search messages",
    placeholder: "Search messages",
  });
  const toggle = h(
    "button",
    {
      class: "search-toggle",
      type: "button",
      "aria-label": "Search messages",
      "aria-expanded": "false",
      "aria-controls": input.id,
    },
    icon(...SEARCH_ICON),
  );
  const form = h("form", { class: "cs-search", role: "search" }, toggle, icon(...SEARCH_ICON), input);

  /** @param {boolean} open */
  function setOpen(open) {
    form.toggleAttribute("data-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  }
  const close = () => setOpen(false);

  toggle.addEventListener("click", () => {
    setOpen(!form.hasAttribute("data-open"));
    if (form.hasAttribute("data-open")) input.focus();
  });
  form.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !form.hasAttribute("data-open")) return;
    event.preventDefault();
    close();
    toggle.focus();
  });
  form.addEventListener("focusout", event => {
    const next = /** @type {Node | null} */ (event.relatedTarget);
    if (!next || !form.contains(next)) close();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const q = input.value.trim();
    close();
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : "/search");
  });

  return { form, close };
}
