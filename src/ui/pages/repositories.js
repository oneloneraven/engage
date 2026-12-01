import { getCounts, getRepositories } from "../api.js";
import { failure, h, loading, replace } from "../dom.js";
import { cellWord, checksFailing, formatTime } from "../format.js";

const MARKS = { pass: "✓", fail: "✕", unknown: "?", skipped: "↷", "n/a": "–" };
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

/** @param {string} status */
const markOf = status => MARKS[/** @type {keyof typeof MARKS} */ (status)] ?? "?";

/**
 * @param {string} error
 */
function readError(error) {
  if (Object.hasOwn(READ_ERRORS, error)) return READ_ERRORS[/** @type {keyof typeof READ_ERRORS} */ (error)];
  return /^guardian-\d+$/.test(error) ? `Guardian answered ${error.slice("guardian-".length)}` : "something went wrong";
}

/**
 * @param {import("../api.js").Guardian} guardian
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
 * Every repository against Guardian's checks: a grid on wide screens, a card per repository on narrow ones.
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function repositoriesPage(container) {
  document.title = "Repositories – Engage";
  const body = h("div", null, loading());
  container.append(
    h(
      "div",
      { class: "page repositories" },
      h("h1", { class: "page-title" }, "Repositories"),
      h("p", null, "Each repository against the checks Guardian runs. Engage only shows them; Guardian watches."),
      body,
    ),
  );
  let alive = true;

  Promise.all([getRepositories(), getCounts()])
    .then(([guardian, counts]) => {
      if (!alive) return;
      const productName = (/** @type {string | null} */ slug) =>
        slug === null ? "No product" : (counts.byProduct[slug]?.name ?? slug);
      const detail = h("div", { class: "cell-detail", "aria-live": "polite" });
      const { checks, repositories } = guardian;

      /** @type {(string | null)[]} */
      const groups = [];
      for (const r of repositories) if (!groups.includes(r.product)) groups.push(r.product);

      /**
       * @param {import("../api.js").Guardian["repositories"][number]} repository
       * @param {{ id: string, title: string }} check
       */
      function cellButton(repository, check) {
        const cell = repository.cells[check.id] ?? { status: "unknown", reason: "Not checked yet", link: null };
        const button = h(
          "button",
          { type: "button", class: "cell", "data-status": cell.status },
          h("span", { class: "mark", "aria-hidden": "true" }, markOf(cell.status)),
          h("span", { class: "cell-word" }, cellWord(cell.status)),
          h("span", { class: "visually-hidden" }, `: ${check.title}, ${repository.name}`),
        );
        button.addEventListener("click", () => {
          replace(
            detail,
            h("h2", { class: "section-title", tabindex: "-1" }, `${repository.name}: ${check.title}`),
            h(
              "p",
              null,
              h("strong", null, cellWord(cell.status)),
              cell.reason ? [". ", ...withCode(cell.reason)] : ".",
            ),
            cell.link &&
              h(
                "p",
                null,
                h("a", { href: cell.link, target: "_blank", rel: "noopener noreferrer" }, "Where to fix it"),
              ),
            h("p", { class: "muted" }, `Checked ${formatTime(repository.checkedAt)}.`),
          );
          /** @type {HTMLElement | null} */ (detail.querySelector("h2"))?.focus();
        });
        return button;
      }

      if (!guardian.connected) {
        replace(
          body,
          h("p", { class: "empty run-line" }, "Guardian isn't connected yet, so there are no results to show."),
        );
        return;
      }
      if (repositories.length === 0) {
        replace(body, statusLine(guardian), h("p", { class: "empty" }, "Guardian hasn't reported any results yet."));
        return;
      }

      const table = h(
        "div",
        { class: "grid-scroll" },
        h(
          "table",
          { class: "conformance-grid" },
          h("caption", { class: "visually-hidden" }, "Each repository against Guardian's checks"),
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", { scope: "col" }, "Repository"),
              checks.map(check => h("th", { scope: "col" }, check.title)),
            ),
          ),
          groups.map(group =>
            h(
              "tbody",
              null,
              h(
                "tr",
                { class: "group" },
                h("th", { scope: "colgroup", colspan: String(checks.length + 1) }, productName(group)),
              ),
              repositories
                .filter(r => r.product === group)
                .map(repository =>
                  h(
                    "tr",
                    { id: repository.repo, "data-failing": String(repository.failing) },
                    h(
                      "th",
                      { scope: "row" },
                      repository.url
                        ? h(
                            "a",
                            { href: repository.url, target: "_blank", rel: "noopener noreferrer" },
                            repository.name,
                          )
                        : repository.name,
                      repository.failing > 0 && h("span", { class: "row-note" }, checksFailing(repository.failing)),
                      repository.stale &&
                        h("span", { class: "row-note" }, `Last checked ${formatTime(repository.checkedAt)}`),
                    ),
                    checks.map(check => h("td", null, cellButton(repository, check))),
                  ),
                ),
            ),
          ),
        ),
      );

      const cards = h(
        "ul",
        { class: "repo-cards", "aria-label": "Repositories" },
        repositories.map(repository => {
          const notable = checks.filter(check =>
            ["fail", "unknown"].includes(repository.cells[check.id]?.status ?? ""),
          );
          return h(
            "li",
            { class: "card", "data-repo": repository.repo },
            h(
              "h2",
              { class: "repo-card-title" },
              repository.name,
              h("span", { class: "muted" }, ` ${productName(repository.product)}`),
            ),
            repository.stale && h("p", { class: "muted" }, `Last checked ${formatTime(repository.checkedAt)}.`),
            notable.length === 0
              ? h("p", { class: "quiet" }, "Every check passes or doesn't apply.")
              : h(
                  "ul",
                  { class: "repo-card-checks" },
                  notable.map(check => {
                    const cell = repository.cells[check.id];
                    return h(
                      "li",
                      { "data-status": cell.status },
                      h("span", { class: "mark", "aria-hidden": "true" }, markOf(cell.status)),
                      h(
                        "span",
                        null,
                        h("strong", null, `${check.title}: ${cellWord(cell.status)}.`),
                        " ",
                        withCode(cell.reason),
                        cell.link && [
                          " ",
                          h("a", { href: cell.link, target: "_blank", rel: "noopener noreferrer" }, "Where to fix it"),
                        ],
                      ),
                    );
                  }),
                ),
          );
        }),
      );

      replace(body, statusLine(guardian), table, detail, cards);
      const target = decodeURIComponent(location.hash.slice(1));
      if (target) document.getElementById(target)?.scrollIntoView({ block: "center" });
    })
    .catch(error => {
      if (alive) replace(body, failure(error.message));
    });

  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}
