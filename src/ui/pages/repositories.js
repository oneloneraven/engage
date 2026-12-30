import { getCounts, getRepositories } from "../api.js";
import { panel } from "../components.js";
import { emptyState, failure, h, loading, replace } from "../dom.js";
import { cellWord, checksFailing, formatTime } from "../format.js";
import { guardianActions } from "../guardian-links.js";
import { markUpdated, onRefresh, redraw, updatedStamp } from "../live.js";

/** @typedef {import("../api.js").Guardian} Guardian */
/** @typedef {Guardian["repositories"][number]} Repository */

const MARKS = { fail: "✕", unknown: "?" };
const READ_ERRORS = {
  "not-configured": "Guardian isn't connected",
  unreachable: "Engage couldn't reach Guardian",
  "guardian-shape": "Guardian's answer wasn't what Engage expected",
  "guardian-401": "Guardian refused Engage's service token",
  "guardian-403": "Guardian refused Engage's service token",
};

/**
 * A reason with its `quoted` names as code.
 * @param {string} text
 */
const withCode = text => text.split("`").map((part, n) => (n % 2 ? h("code", null, part) : part));

/**
 * @param {string} error
 */
function readError(error) {
  if (Object.hasOwn(READ_ERRORS, error)) return READ_ERRORS[/** @type {keyof typeof READ_ERRORS} */ (error)];
  return /^guardian-\d+$/.test(error) ? `Guardian answered ${error.slice("guardian-".length)}` : "something went wrong";
}

/**
 * @param {Guardian} guardian
 */
function statusLine({ refreshedAt, standard, stale, lastError }) {
  const lines = [];
  if (!refreshedAt) lines.push("Engage hasn't read Guardian's results yet. It reads them every five minutes.");
  else {
    lines.push(
      `Guardian's results as of ${formatTime(refreshedAt)}${standard === null ? "" : `, against standard ${standard}`}.`,
    );
    if (stale) lines.push("That's over 30 minutes ago, so these results may be out of date.");
  }
  if (lastError) lines.push(`The last read, ${formatTime(lastError.at)}, didn't work: ${readError(lastError.error)}.`);
  return h("p", { class: "muted run-line" }, lines.join(" "));
}

/**
 * A repository's checks with a status, in the order Guardian lists them.
 * @param {Guardian["checks"]} checks
 * @param {Repository} repository
 * @param {"fail" | "unknown"} status
 */
const checksThat = (checks, repository, status) =>
  checks.map(({ id, title }) => ({ id, title, ...repository.cells[id] })).filter(check => check.status === status);

/** @param {Repository} repository */
const nameOf = ({ name, url }) =>
  url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, name) : name;

/** @param {Repository} repository */
const lastChecked = ({ stale, checkedAt }) =>
  stale && h("span", { class: "muted" }, `Last checked ${formatTime(checkedAt)}`);

/**
 * A repository's failing checks and then its unknown ones, each with its reason and where in Guardian to deal with it.
 * @param {Guardian["checks"]} checks
 * @param {Repository} repository
 * @param {string | undefined} guardian
 */
function troubled(checks, repository, guardian) {
  const listed = [...checksThat(checks, repository, "fail"), ...checksThat(checks, repository, "unknown")];
  const id = `repository-${repository.name.replace(/[^A-Za-z0-9_-]/g, "-")}`;
  const counted = repository.failing > 0 ? checksFailing(repository.failing) : "Nothing failing, but not all known";
  return h(
    "div",
    { id: repository.repo, class: "repository", "data-failing": String(repository.failing) },
    panel(
      id,
      nameOf(repository),
      [
        repository.stale && h("p", { class: "repository-facts" }, lastChecked(repository)),
        h(
          "ul",
          { class: "failing-checks" },
          listed.map(check =>
            h(
              "li",
              { "data-status": check.status, "data-check": check.id },
              h(
                "span",
                { class: "mark", "aria-hidden": "true" },
                MARKS[/** @type {keyof typeof MARKS} */ (check.status)],
              ),
              h(
                "div",
                { class: "failing-check" },
                h("h3", { class: "cs-heading" }, `${check.title}: ${cellWord(check.status)}`),
                check.reason && h("p", null, withCode(check.reason)),
              ),
              h(
                "span",
                { class: "row-actions" },
                guardianActions(guardian, check, `${check.title} on ${repository.name}`),
              ),
            ),
          ),
        ),
      ],
      { meta: counted, scroll: false },
    ),
  );
}

/**
 * The repositories of one product, or those with none: what's failing or unknown, then a line for each that passes.
 * @param {Guardian} guardian
 * @param {string | null} slug
 * @param {string | undefined} link Guardian's address
 */
function content(guardian, slug, link) {
  if (!guardian.connected) {
    return [h("p", { class: "empty run-line" }, "Guardian isn't connected yet, so there are no results to show.")];
  }
  const { checks } = guardian;
  const repositories = guardian.repositories.filter(repository => repository.product === slug);
  if (repositories.length === 0) {
    return [statusLine(guardian), emptyState("Guardian hasn't reported any results here yet.")];
  }
  const unknown = (/** @type {Repository} */ repository) => checksThat(checks, repository, "unknown").length > 0;
  const failing = repositories.filter(repository => repository.failing > 0);
  const unsure = repositories.filter(repository => repository.failing === 0 && unknown(repository));
  const passing = repositories.filter(repository => repository.failing === 0 && !unknown(repository));
  return [
    statusLine(guardian),
    ...[...failing, ...unsure].map(repository => troubled(checks, repository, link)),
    passing.length > 0 &&
      panel(
        "passing-title",
        "Passing every check",
        h(
          "ul",
          { class: "passing" },
          passing.map(repository =>
            h("li", { id: repository.repo }, h("span", null, nameOf(repository)), lastChecked(repository)),
          ),
        ),
        { meta: String(passing.length), scroll: false },
      ),
  ];
}

/**
 * @param {HTMLElement} container
 * @param {string | null} slug
 * @returns {import("../router.js").Page}
 */
function mountRepositories(container, slug) {
  const body = h("div", { class: "repositories" }, loading());
  container.append(body);
  let alive = true;
  let shown = false;

  async function load() {
    const [guardian, { links }] = await Promise.all([getRepositories(), getCounts()]);
    if (!alive) return;
    const next = content(guardian, slug, links?.guardian);
    if (shown) {
      redraw(body, next);
      return;
    }
    shown = true;
    markUpdated();
    replace(body, ...next);
    const target = decodeURIComponent(location.hash.slice(1));
    if (target) document.getElementById(target)?.scrollIntoView({ block: "center" });
  }

  load().catch(error => {
    if (alive) replace(body, failure(error.message));
  });
  const stop = onRefresh(load);

  return {
    update() {},
    destroy() {
      alive = false;
      stop();
    },
  };
}

/**
 * @param {HTMLElement} container
 * @param {{ product: { slug: string, name: string } }} options
 */
export function repositoriesPage(container, { product }) {
  document.title = `Repositories – ${product.name} – Engage`;
  return mountRepositories(container, product.slug);
}

/**
 * The repositories no product owns, with Guardian's checks on the organisation, the Cloudflare account and Coraxia.
 * @param {HTMLElement} container
 */
export function otherRepositoriesPage(container) {
  document.title = "Other repositories – Engage";
  const stamp = updatedStamp();
  stamp.hidden = false;
  container.append(h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Other repositories"), stamp));
  return mountRepositories(container, null);
}
