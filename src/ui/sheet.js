import { h } from "./dom.js";

const CLOSE = "Close";
let count = 0;

/**
 * Opens a sheet over the bottom of the page. It closes on a choice, on Close, on Escape and on a press outside it, and
 * focus goes back to what opened it.
 * @param {string} title
 * @param {(close: () => void) => import("./dom.js").Child[]} content
 */
export function openSheet(title, content) {
  const id = `sheet-title-${++count}`;
  const dialog = h("dialog", { class: "sheet", "aria-labelledby": id });
  const close = () => dialog.close();
  dialog.append(
    h(
      "div",
      { class: "sheet-body" },
      h("h2", { class: "cs-heading", id }, title),
      ...content(close),
      h("button", { type: "button", class: "cs-button", onclick: close }, CLOSE),
    ),
  );
  dialog.addEventListener("click", event => {
    if (event.target === dialog || (event.target instanceof Element && event.target.closest("a"))) close();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
