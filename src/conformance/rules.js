export const SUPPORTED_VERSION = 1;

/**
 * @typedef {string | { context: string, when?: string | string[] }} RequiredCheck
 * @typedef {{ id: string, title: string, kind: string, modules: string[], step?: string, paths?: string[], names?: string[], workflow?: string, when?: string | string[] }} Check
 * @typedef {{ version: number, flagDefaults: Record<string, unknown>, checks: Check[], requiredChecks: Record<string, RequiredCheck[]> }} Rules
 */

export class RulesError extends Error {}

const ID = /^[a-z0-9-]{1,40}$/;

/** @param {unknown} value */
const strings = value => (Array.isArray(value) && value.every(item => typeof item === "string") ? value : null);

/**
 * Bootstrap's conformance rules. A kind Engage doesn't know is kept: the run shows it as Unknown.
 * @param {string} text
 * @returns {Rules}
 */
export function parseRules(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RulesError("Bootstrap's rules file isn't JSON");
  }
  if (!Number.isSafeInteger(raw?.version)) throw new RulesError("Bootstrap's rules file has no version");
  if (!Array.isArray(raw.checks)) throw new RulesError("Bootstrap's rules file has no checks");
  const checks = raw.checks.map((/** @type {any} */ check) => {
    const modules = strings(check?.modules);
    if (!ID.test(check?.id ?? "") || typeof check.kind !== "string" || typeof check.title !== "string" || !modules)
      throw new RulesError("A check in bootstrap's rules file is malformed");
    return {
      id: check.id,
      title: check.title,
      kind: check.kind,
      modules,
      ...(typeof check.step === "string" && { step: check.step }),
      ...(strings(check.paths) && { paths: check.paths }),
      ...(strings(check.names) && { names: check.names }),
      ...(typeof check.workflow === "string" && { workflow: check.workflow }),
      ...((typeof check.when === "string" || strings(check.when)) && { when: check.when }),
    };
  });
  if (new Set(checks.map((/** @type {Check} */ c) => c.id)).size !== checks.length)
    throw new RulesError("Bootstrap's rules file repeats a check");
  const requiredChecks =
    raw.requiredChecks && typeof raw.requiredChecks === "object" && !Array.isArray(raw.requiredChecks)
      ? raw.requiredChecks
      : {};
  const flagDefaults =
    raw.flagDefaults && typeof raw.flagDefaults === "object" && !Array.isArray(raw.flagDefaults)
      ? raw.flagDefaults
      : {};
  return { version: raw.version, flagDefaults, checks, requiredChecks };
}

/**
 * A bootstrap `when`, in the grammar its renderer uses: an answer key (truthy), `!key` (falsy), terms joined by `&`
 * (all hold), or an array of those (any holds). An answer the repository's record lacks falls back to `defaults`.
 * @param {string | string[] | undefined} when
 * @param {Record<string, unknown>} answers
 * @param {Record<string, unknown>} [defaults]
 */
export function whenHolds(when, answers, defaults = {}) {
  if (when === undefined) return true;
  const value = (/** @type {string} */ key) => {
    if (Object.hasOwn(answers, key) && answers[key] !== undefined && answers[key] !== null)
      return Boolean(answers[key]);
    return Object.hasOwn(defaults, key) && Boolean(defaults[key]);
  };
  const term = (/** @type {string} */ text) => (text.startsWith("!") ? !value(text.slice(1)) : value(text));
  const condition = (/** @type {string} */ text) => text.split("&").every(term);
  return Array.isArray(when) ? when.some(condition) : condition(when);
}
