import { decideRelease, getProduct, getRelease, listReleases } from "../api.js";
import { emptyRow, fact, panel, pill, table } from "../components.js";
import { emptyState, failure, guarded, h, link, loading, replace, setupState } from "../dom.js";
import { formatDay, formatTime, releaseWord, waitedFor } from "../format.js";

const NOTE_MAX = 1000;
/** @type {Record<"success" | "failure" | "pending" | "unknown", [import("../format.js").Tone, string]>} */
const CHECKS = {
  success: ["", "Checks passed"],
  failure: ["danger", "Checks failed"],
  pending: ["attention", "Checks still running"],
  unknown: ["muted", "Checks unknown"],
};

/** @param {import("../api.js").Release} release */
const releaseTitle = release => `${release.ref ?? release.sha.slice(0, 7)} to ${release.environment}`;

/**
 * One product's releases, waiting first and then the rest, with the one open beside them.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context its params start at the release id
 * @param {{ product: { slug: string, name: string, route: string }, base: string }} options
 * @returns {import("../router.js").Page}
 */
export function releasesPage(container, context, { product, base }) {
  document.title = `Releases – ${product.name} – Engage`;
  let releaseId = context.params[0] || null;
  let alive = true;
  const lists = h("div", { class: "release-lists" });
  const listStatus = h("div", { class: "status" }, loading());
  const detail = h("div", { class: "release-detail" });
  const root = h("div", { class: "releases" }, listStatus, lists, detail);
  container.append(root);

  /**
   * @param {import("../api.js").Release} release
   * @param {boolean} decided
   */
  const row = (release, decided) =>
    h(
      "tr",
      { "data-id": release.id },
      h(
        "td",
        { class: "cs-truncate" },
        h(
          "a",
          {
            href: `${base}/${encodeURIComponent(release.id)}`,
            "data-link": "",
            ...(release.id === releaseId && { "aria-current": "true" }),
          },
          releaseTitle(release),
        ),
      ),
      h("td", { class: "cs-truncate muted" }, release.repo),
      decided
        ? [h("td", null, releaseWord(release.state)), h("td", { class: "cs-num muted" }, formatDay(release.createdAt))]
        : h("td", { class: "cs-num muted" }, waitedFor(release.createdAt)),
    );

  async function loadList() {
    try {
      const [{ releases }, { gated }] = await Promise.all([
        listReleases({ product: product.slug }),
        getProduct(product.route),
      ]);
      if (!alive) return;
      const waiting = releases.filter(release => release.state === "pending");
      const earlier = releases.filter(release => release.state !== "pending");
      if (gated.length === 0 && releases.length === 0) {
        replace(
          listStatus,
          setupState(
            `Releases waiting for your approval before they go out, and the ones you've decided, for ${product.name}'s repositories.`,
            "No repositories are gated yet.",
            "the release gate",
            "release-gate.md",
          ),
        );
        replace(lists);
        if (releaseId === null) replace(detail);
        return;
      }
      replace(listStatus);
      replace(
        lists,
        panel(
          "waiting-title",
          "Waiting",
          table(
            [{ text: "Release" }, { text: "Repository" }, { text: "Waiting", class: "cs-num" }],
            waiting.length ? waiting.map(release => row(release, false)) : emptyRow(3, "Nothing is waiting to go out."),
          ),
        ),
        earlier.length > 0 &&
          panel(
            "earlier-title",
            "Earlier",
            table(
              [{ text: "Release" }, { text: "Repository" }, { text: "State" }, { text: "Date", class: "cs-num" }],
              earlier.map(release => row(release, true)),
            ),
          ),
      );
    } catch (error) {
      if (alive) replace(listStatus, failure(/** @type {Error} */ (error).message));
    }
  }

  /** @param {boolean} [finish] whether a waiting release asks Engage to finish its approval, which only a fresh draw does */
  async function drawDetail(finish = true) {
    root.classList.toggle("has-item", releaseId !== null);
    if (releaseId === null) {
      replace(detail, emptyState("Pick a release from the list to review it."));
      return;
    }
    const id = releaseId;
    replace(detail, loading("Loading the release…"));
    try {
      const { release, approveUrl, pulls, checks, redeploy, reason } = await getRelease(id);
      if (!alive || id !== releaseId) return;
      if (release.product !== product.slug) {
        replace(detail, failure(`That release isn't one of ${product.name}'s.`));
        return;
      }
      const [checksTone, checksWord] = CHECKS[checks.conclusion];
      const facts = panel(
        "release-title",
        releaseTitle(release),
        h(
          "dl",
          { class: "cs-kv" },
          fact("Repository", release.repo),
          fact("Commit", release.sha.slice(0, 7)),
          redeploy && fact("Redeploy", `This commit is already released to ${release.environment}.`),
          reason && fact("Reason", reason),
          fact(
            "Checks",
            pill(checksTone, checksWord),
            checks.url && [
              " ",
              h(
                "a",
                { href: checks.url, rel: "noopener noreferrer", target: "_blank" },
                checks.conclusion === "failure" ? "Open the failed check on GitHub" : "Open the run on GitHub",
              ),
            ],
          ),
          fact("Asked", h("time", { datetime: release.createdAt }, formatTime(release.createdAt))),
        ),
        { scroll: false, focusable: true },
      );
      const heading = /** @type {HTMLElement} */ (facts.querySelector("h2"));
      const status = h("div", { class: "status" });
      replace(
        detail,
        h("p", { class: "back" }, link(base, "Back to releases")),
        facts,
        panel(
          "pulls-title",
          "What's going out",
          table(
            [{ text: "Pull request" }, { text: "Title" }],
            pulls.length === 0
              ? emptyRow(
                  2,
                  redeploy
                    ? `No changes from this repository: this rebuilds ${release.ref ?? release.sha.slice(0, 7)}.`
                    : "No pull requests found since the last release to this environment.",
                )
              : pulls.map(pull =>
                  h(
                    "tr",
                    null,
                    h(
                      "td",
                      null,
                      h("a", { href: pull.url, rel: "noopener noreferrer", target: "_blank" }, `#${pull.number}`),
                    ),
                    h("td", { class: "wrap" }, pull.title),
                  ),
                ),
          ),
        ),
        release.state === "pending"
          ? decisionPanel(release, approveUrl, status)
          : panel("outcome-title", "Outcome", h("p", { class: "panel-body" }, `This release was ${release.state}.`), {
              scroll: false,
            }),
        status,
      );
      heading.focus();
      if (finish && release.state === "pending" && approveUrl) finishApproval(release.id, status, false);
    } catch (error) {
      if (alive && id === releaseId) replace(detail, failure(/** @type {Error} */ (error).message));
    }
  }

  /**
   * Asks Engage to finish the approval Coraxia may now hold. It runs once for each draw of a waiting release, and
   * again only when the owner presses Check again.
   * @param {string} releaseId
   * @param {HTMLElement} status
   * @param {boolean} asked whether the owner asked, so "not approved yet" is worth saying
   */
  async function finishApproval(releaseId, status, asked) {
    replace(status, loading("Checking Coraxia's approval…"));
    try {
      await decideRelease(releaseId, "approve", "");
      replace(status);
      await Promise.all([loadList(), drawDetail(false)]);
    } catch (error) {
      if (!alive) return;
      const { code, message } = /** @type {Error & { code?: string }} */ (error);
      if (code === "release-not-pending") {
        replace(status);
        await Promise.all([loadList(), drawDetail(false)]);
        return;
      }
      if (code === "release-not-approved-in-coraxia" && !asked) {
        replace(status);
        return;
      }
      const again = guarded(h("button", { type: "button", class: "cs-button" }, "Check again"), () =>
        finishApproval(releaseId, status, true),
      );
      replace(status, failure(message), again);
    }
  }

  /**
   * @param {import("../api.js").Release} release
   * @param {string | null} approveUrl
   * @param {HTMLElement} status
   */
  function decisionPanel(release, approveUrl, status) {
    const note = h("textarea", {
      class: "cs-input",
      id: "release-note",
      name: "note",
      rows: "3",
      maxlength: String(NOTE_MAX),
    });
    const actions = h("div", { class: "buttons" });
    const rejectNow = async () => {
      replace(status);
      try {
        await decideRelease(release.id, "reject", note.value.trim());
        await Promise.all([loadList(), drawDetail()]);
      } catch (error) {
        replace(status, failure(/** @type {Error} */ (error).message));
      }
    };
    const approve = approveUrl
      ? h("a", { class: "cs-button cs-attention", href: approveUrl }, "Approve in Coraxia")
      : null;
    const reject = h("button", { type: "button", class: "cs-button cs-destructive" }, "Reject");
    reject.addEventListener("click", () => {
      const confirm = guarded(
        h("button", { type: "button", class: "cs-button cs-destructive" }, "Reject release"),
        rejectNow,
      );
      const keep = h("button", { type: "button", class: "cs-button" }, "Keep it waiting");
      keep.addEventListener("click", () => {
        replace(actions, approve, reject);
        reject.focus();
      });
      replace(actions, h("span", { class: "confirm" }, h("span", null, "Reject this release?"), confirm, keep));
      confirm.focus();
    });
    replace(actions, approve, reject);
    return panel(
      "decide-title",
      "Decide",
      h(
        "div",
        { class: "panel-body" },
        !approveUrl &&
          h(
            "p",
            { class: "muted" },
            "This release was recorded before approvals moved to Coraxia: re-run the job to approve it.",
          ),
        h(
          "div",
          { class: "cs-field" },
          h("label", { class: "cs-label", for: "release-note" }, "Note (optional, sent to GitHub with a rejection)"),
          note,
        ),
        actions,
      ),
      { scroll: false },
    );
  }

  loadList();
  drawDetail();

  return {
    update(next) {
      const nextId = next.params[0] || null;
      if (nextId === releaseId) return;
      releaseId = nextId;
      for (const tr of lists.querySelectorAll("tr[data-id]")) {
        const a = tr.querySelector("a");
        if (tr.getAttribute("data-id") === releaseId) a?.setAttribute("aria-current", "true");
        else a?.removeAttribute("aria-current");
      }
      drawDetail();
    },
    destroy() {
      alive = false;
    },
  };
}
