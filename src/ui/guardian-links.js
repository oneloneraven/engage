import { h } from "./dom.js";

const FIX_LABELS = { "accept-record": "Review and accept", "allow-app": "Allow the app" };
const OPEN = "Open in Guardian";

/**
 * @param {string | undefined} guardian Guardian's address
 * @param {string} path
 */
const address = (guardian, path) => (guardian ? new URL(path, guardian).href : null);

/**
 * The buttons for a failing or unknown check, all in Guardian: the fix, named for what it does, then an exception.
 * There are none until Guardian's address is configured.
 * @param {string | undefined} guardian Guardian's address
 * @param {{ fix: { kind: string, path: string } | null, exceptionPath: string | null }} check
 * @param {string} about read out after each label, to tell identical buttons apart
 */
export function guardianActions(guardian, { fix, exceptionPath }, about) {
  const button = (/** @type {string | null} */ href, /** @type {string} */ label) =>
    href && h("a", { class: "cs-button cs-small", href }, label, h("span", { class: "visually-hidden" }, ` ${about}`));
  const label =
    fix && Object.hasOwn(FIX_LABELS, fix.kind) ? FIX_LABELS[/** @type {keyof typeof FIX_LABELS} */ (fix.kind)] : OPEN;
  return [
    button(address(guardian, fix?.path ?? "/"), label),
    exceptionPath !== null && button(address(guardian, exceptionPath), "Add exception"),
  ];
}

/**
 * The one check whose buttons speak for a whole repository: its only failure, or any of several with the same fix.
 * @template {{ fix: { kind: string, path: string } | null, exceptionPath: string | null }} T
 * @param {T[]} checks
 * @returns {{ fix: T["fix"], exceptionPath: string | null } | null}
 */
export function sharedFix(checks) {
  const [first, ...rest] = checks;
  if (!first) return null;
  if (rest.length === 0) return first;
  return first.fix && rest.every(({ fix }) => fix?.path === first.fix?.path)
    ? { fix: first.fix, exceptionPath: null }
    : null;
}
