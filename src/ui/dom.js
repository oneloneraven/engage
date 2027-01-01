/** @typedef {Node | string | null | undefined | false} Child */

/**
 * Builds an element. Strings become text nodes, so nothing passed in is ever parsed as markup.
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Record<string, unknown> | null} [attributes]
 * @param {...(Child | Child[])} children
 * @returns {HTMLElementTagNameMap[T]}
 */
export function h(tag, attributes, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on") && typeof value === "function") {
      element.addEventListener(name.slice(2).toLowerCase(), /** @type {EventListener} */ (value));
    } else if (name === "class") {
      element.className = String(value);
    } else if (value === true) {
      element.setAttribute(name, "");
    } else {
      element.setAttribute(name, String(value));
    }
  }
  append(element, children);
  return element;
}

/**
 * @param {ParentNode} parent
 * @param {(Child | Child[])[]} children
 */
export function append(parent, children) {
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
}

/**
 * @param {ParentNode} parent
 * @param {...(Child | Child[])} children
 */
export function replace(parent, ...children) {
  parent.replaceChildren();
  append(parent, children);
}

/** @param {string} text */
export const emptyState = text => h("p", { class: "empty" }, text);

const RUNBOOKS = "https://github.com/oneloneraven/oneloneraven-vault/blob/main/engage/runbooks";

/**
 * @param {string} runbook its path under the vault's engage/runbooks
 * @param {...(Child | Child[])} children
 */
export const runbookLink = (runbook, ...children) =>
  h("a", { href: `${RUNBOOKS}/${runbook}`, target: "_blank", rel: "noopener noreferrer" }, ...children);

/**
 * A page that isn't set up for this product yet: what it would show, and the runbook that turns it on.
 * @param {string} shows what the page shows once set up
 * @param {string} missing what isn't there yet
 * @param {string} turnOn what the runbook turns on
 * @param {string} runbook its path under the vault's engage/runbooks
 */
export const setupState = (shows, missing, turnOn, runbook) =>
  h(
    "div",
    { class: "setup-state" },
    h("p", null, shows),
    h("p", { class: "muted" }, `${missing} Turning on ${turnOn}: `, runbookLink(runbook, "the runbook"), "."),
  );

/** @param {string} text */
export const loading = (text = "Loading…") => h("p", { class: "muted", role: "status" }, text);

/**
 * @param {string} text
 * @returns {HTMLElement}
 */
export const failure = text => h("p", { class: "error", role: "alert" }, text);

/**
 * @param {string} href
 * @param {...(Child | Child[])} children
 */
export const link = (href, ...children) => h("a", { href, "data-link": "" }, ...children);

/** @returns {boolean} */
export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Runs a button's async action once at a time, disabling it while it works.
 * @param {HTMLButtonElement} button
 * @param {() => Promise<void>} action
 */
export function guarded(button, action) {
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

const SVG = "http://www.w3.org/2000/svg";

/**
 * A decorative stroke icon drawn from path data.
 * @param {...string} paths
 * @returns {SVGSVGElement}
 */
export function icon(...paths) {
  const svg = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    width: "22",
    height: "22",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(name, value);
  for (const d of paths) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The chevron in a circle on anything that opens. */
export function expandIcon() {
  const svg = icon("M7 10h10l-5 5.5z");
  svg.setAttribute("class", "cs-expand");
  return svg;
}
