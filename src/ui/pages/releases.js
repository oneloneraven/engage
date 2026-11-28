import { decideRelease, getProduct, getRelease, listReleases } from "../api.js";
import { emptyState, failure, guarded, h, link, loading, replace, setupState } from "../dom.js";
import { formatDay, formatTime, releaseWord, waitedFor } from "../format.js";

const NOTE_MAX = 1000;
const CHECKS = {
  success: "Checks passed",
  failure: "Checks failed",
  pending: "Checks still running",
  unknown: "Checks unknown",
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
  const detail = h("section", { class: "detail-pane", "aria-label": "Release" });
  const split = h(
    "div",
    { class: "split" },
    h(
      "section",
      { class: "list-pane", "aria-labelledby": "releases-title" },
      h("h2", { id: "releases-title", class: "visually-hidden" }, "Releases"),
      listStatus,
      lists,
    ),
    detail,
  );
  container.append(split);

  /** @param {import("../api.js").Release} release */
  const row = release =>
    h(
      "li",
      { "data-id": release.id },
      h(
        "a",
        {
          class: "row-link",
          href: `${base}/${encodeURIComponent(release.id)}`,
          "data-link": "",
          ...(release.id === releaseId && { "aria-current": "true" }),
        },
        h(
          "span",
          { class: "row-body" },
          h(
            "span",
            { class: "row-top" },
            h("span", { class: "row-title" }, releaseTitle(release)),
            h(
              "span",
              { class: "row-time" },
              release.state === "pending" ? waitedFor(release.createdAt) : formatDay(release.createdAt),
            ),
          ),
          h(
            "span",
            { class: "row-tags" },
            release.state !== "pending" && h("span", { class: "row-state" }, releaseWord(release.state)),
            h("span", { class: "row-product" }, release.repo),
          ),
        ),
      ),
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
        split.classList.add("unset");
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
        h(
          "section",
          { "aria-labelledby": "waiting-title" },
          h("h3", { id: "waiting-title", class: "col-title" }, "Waiting"),
          waiting.length ? h("ul", { class: "rows" }, waiting.map(row)) : emptyState("Nothing is waiting to go out."),
        ),
        earlier.length > 0 &&
          h(
            "section",
            { "aria-labelledby": "earlier-title" },
            h("h3", { id: "earlier-title", class: "col-title" }, "Earlier"),
            h("ul", { class: "rows" }, earlier.map(row)),
          ),
      );
    } catch (error) {
      if (alive) replace(listStatus, failure(/** @type {Error} */ (error).message));
    }
  }

  /** @param {boolean} [finish] whether a waiting release asks Engage to finish its approval, which only a fresh draw does */
  async function drawDetail(finish = true) {
    split.classList.toggle("has-item", releaseId !== null);
    if (releaseId === null) {
      replace(detail, h("div", { class: "empty-pane" }, emptyState("Pick a release from the list to review it.")));
      return;
    }
    const id = releaseId;
    replace(detail, loading("Loading the release…"));
    try {
      const { release, approveUrl, pulls, checks } = await getRelease(id);
      if (!alive || id !== releaseId) return;
      if (release.product !== product.slug) {
        replace(detail, failure(`That release isn't one of ${product.name}'s.`));
        return;
      }
      const heading = h("h2", { class: "item-title", tabindex: "-1" }, releaseTitle(release));
      const status = h("div", { class: "status" });
      replace(
        detail,
        h("p", { class: "back" }, link(base, "Back to releases")),
        h(
          "header",
          { class: "item-header" },
          h(
            "ul",
            { class: "item-chips", "aria-label": "About this release" },
            h("li", null, release.repo),
            h("li", null, `Commit ${release.sha.slice(0, 7)}`),
            h("li", { class: `checks ${checks.conclusion}` }, CHECKS[checks.conclusion]),
          ),
          heading,
          h(
            "p",
            { class: "muted" },
            "Asked ",
            h("time", { datetime: release.createdAt }, formatTime(release.createdAt)),
            checks.url && [
              ". ",
              h("a", { href: checks.url, rel: "noopener noreferrer", target: "_blank" }, "Open the run on GitHub"),
            ],
          ),
        ),
        h(
          "section",
          { "aria-labelledby": "pulls-title" },
          h("h3", { id: "pulls-title", class: "section-title" }, "What's going out"),
          pulls.length === 0
            ? h("p", { class: "muted" }, "No pull requests found since the last release to this environment.")
            : h(
                "ul",
                { class: "pulls" },
                pulls.map(pull =>
                  h(
                    "li",
                    null,
                    h("a", { href: pull.url, rel: "noopener noreferrer", target: "_blank" }, `#${pull.number}`),
                    ` ${pull.title}`,
                  ),
                ),
              ),
        ),
        release.state === "pending"
          ? decisionPanel(release, approveUrl, status)
          : h("p", { class: "muted" }, `This release was ${release.state}.`),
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
      const again = guarded(h("button", { type: "button" }, "Check again"), () =>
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
    const note = h("textarea", { id: "release-note", name: "note", rows: "3", maxlength: String(NOTE_MAX) });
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
    const approve = approveUrl ? h("a", { class: "button attention", href: approveUrl }, "Approve in Coraxia") : null;
    const reject = h("button", { type: "button", class: "danger" }, "Reject");
    reject.addEventListener("click", () => {
      const confirm = guarded(h("button", { type: "button", class: "danger solid" }, "Reject release"), rejectNow);
      const keep = h("button", { type: "button" }, "Keep it waiting");
      keep.addEventListener("click", () => {
        replace(actions, approve, reject);
        reject.focus();
      });
      replace(actions, h("span", { class: "confirm" }, h("span", null, "Reject this release?"), confirm, keep));
      confirm.focus();
    });
    replace(actions, approve, reject);
    return h(
      "section",
      { class: "panel", "aria-label": "Decide" },
      !approveUrl &&
        h(
          "p",
          { class: "muted" },
          "This release was recorded before approvals moved to Coraxia: re-run the job to approve it.",
        ),
      h(
        "div",
        { class: "field" },
        h("label", { for: "release-note" }, "Note (optional, sent to GitHub with a rejection)"),
        note,
      ),
      actions,
    );
  }

  loadList();
  drawDetail();

  return {
    update(next) {
      const nextId = next.params[0] || null;
      if (nextId === releaseId) return;
      releaseId = nextId;
      for (const li of lists.querySelectorAll("li[data-id]")) {
        const a = li.querySelector("a");
        if (li.getAttribute("data-id") === releaseId) a?.setAttribute("aria-current", "true");
        else a?.removeAttribute("aria-current");
      }
      drawDetail();
    },
    destroy() {
      alive = false;
    },
  };
}
