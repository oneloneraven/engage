import { getCounts, getRepositories } from "../api.js";
import { fact, panel } from "../components.js";
import { failure, h, loading, replace } from "../dom.js";
import { cellWord, checksFailing, formatTime } from "../format.js";

const MARKS = { pass: "✓", fail: "✕", unknown: "?", skipped: "↷", "n/a": "–" };
const STATE_CLASS = { fail: " cs-fail", unknown: " cs-unknown", "n/a": " cs-na", skipped: " cs-na" };
const LEGEND = [
  ["pass", "Pass"],
  ["fail", "Fail"],
  ["unknown", "Unknown"],
  ["n/a", "Doesn't apply"],
  ["skipped", "Skipped"],
];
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
const stateClass = status => STATE_CLASS[/** @type {keyof typeof STATE_CLASS} */ (status)] ?? "";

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
 * Every repository against Guardian's checks: a grid with the selected result beside it on wide screens, a card per repository on narrow ones.
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function repositoriesPage(container) {
  document.title = "Repositories – Engage";
  const body = h("div", { class: "repositories-body" }, loading());
  const context = h("span", { class: "cs-context" });
  container.append(
    h(
      "div",
      { class: "repositories" },
      h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Repositories"), context),
      h(
        "p",
        { class: "muted" },
        "Each repository against the checks Guardian runs. Engage only shows them; Guardian watches.",
      ),
      body,
    ),
  );
  let alive = true;

  Promise.all([getRepositories(), getCounts()])
    .then(([guardian, counts]) => {
      if (!alive) return;
      const productName = (/** @type {string | null} */ slug) =>
        slug === null ? "No product" : (counts.byProduct[slug]?.name ?? slug);
      const productColour = (/** @type {string | null} */ slug) =>
        slug === null ? null : counts.byProduct[slug]?.colour;
      const { checks, repositories } = guardian;
      const side = h(
        "aside",
        { class: "cs-side", "aria-label": "Selected result", "aria-live": "polite" },
        h("p", { class: "muted" }, "Choose a result to see why it has that state."),
      );
      /** @type {HTMLButtonElement | null} */
      let selected = null;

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
          {
            type: "button",
            class: `cs-check${stateClass(cell.status)}`,
            "data-status": cell.status,
            "aria-label": `${repository.name}, ${check.title}: ${cellWord(cell.status)}`,
            "aria-pressed": "false",
          },
          markOf(cell.status),
        );
        button.addEventListener("click", () => {
          selected?.setAttribute("aria-pressed", "false");
          button.setAttribute("aria-pressed", "true");
          selected = button;
          replace(
            side,
            h("h2", { class: "cs-heading", tabindex: "-1" }, `${repository.name}: ${check.title}`),
            cell.reason && h("p", null, withCode(cell.reason)),
            h(
              "dl",
              { class: "cs-kv" },
              fact("State", `${markOf(cell.status)} ${cellWord(cell.status)}`),
              fact("Checked", formatTime(repository.checkedAt)),
            ),
            cell.link &&
              h(
                "div",
                null,
                h(
                  "a",
                  { class: "cs-button cs-small", href: cell.link, target: "_blank", rel: "noopener noreferrer" },
                  "Where to fix it",
                ),
              ),
          );
          /** @type {HTMLElement | null} */ (side.querySelector("h2"))?.focus();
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

      const failing = repositories.filter(r => r.failing > 0).length;
      context.textContent = `${repositories.length} ${repositories.length === 1 ? "repository" : "repositories"} · ${failing} failing`;

      const grid = h(
        "table",
        { class: "cs-table check-grid" },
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
              h(
                "th",
                { scope: "colgroup", colspan: String(checks.length + 1) },
                h(
                  "span",
                  { class: "product-cell" },
                  h("span", { class: "cs-swatch", "data-colour": productColour(group) ?? "", "aria-hidden": "true" }),
                  productName(group),
                ),
              ),
            ),
            repositories
              .filter(r => r.product === group)
              .map(repository =>
                h(
                  "tr",
                  { id: repository.repo, "data-failing": String(repository.failing) },
                  h(
                    "th",
                    { scope: "row", class: "cs-truncate", title: repository.name },
                    repository.url
                      ? h("a", { href: repository.url, target: "_blank", rel: "noopener noreferrer" }, repository.name)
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
      );

      const legend = h(
        "ul",
        { class: "cs-legend", "aria-label": "Key" },
        LEGEND.map(([status, word]) =>
          h("li", { class: status === "fail" ? "cs-fail" : null }, `${markOf(status)} ${word}`),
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
            { "data-repo": repository.repo },
            h(
              "h2",
              { class: "cs-heading" },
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

      replace(
        body,
        statusLine(guardian),
        h(
          "div",
          { class: "cs-split" },
          panel("checks-title", "Checks", [h("div", { class: "cs-scroll" }, grid), legend], { scroll: false }),
          side,
        ),
        cards,
      );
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
