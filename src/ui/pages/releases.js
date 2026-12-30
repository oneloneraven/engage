import { decideRelease, getProduct, getRelease, listReleases } from "../api.js";
import { emptyRow, fact, panel, pill, stackedTable, table } from "../components.js";
import { emptyState, failure, guarded, h, link, loading, replace, setupState } from "../dom.js";
import { destination, environmentName, formatDay, formatTime, releaseWord, waitedFor } from "../format.js";
import { onRefresh, redraw, refreshNow } from "../live.js";

const NOTE_MAX = 1000;
const RETURN_MS = 30 * 60_000;
const RETRY_MS = 2000;
const RETRIES = 3;

/** @param {string} id */
const approvingKey = id => `engage.approving.${id}`;

/**
 * Whether this tab left for Coraxia to approve the release in the last half hour, so coming back should wait for it.
 * @param {string} id
 */
function cameBackFromCoraxia(id) {
  try {
    const at = Number(sessionStorage.getItem(approvingKey(id)));
    return Number.isFinite(at) && at > 0 && Date.now() - at < RETURN_MS;
  } catch {
    return false;
  }
}

/** @param {string} id */
function forgetApproving(id) {
  try {
    sessionStorage.removeItem(approvingKey(id));
  } catch {}
}
/** @type {Record<"success" | "failure" | "pending" | "unknown", [import("../format.js").Tone, string]>} */
const CHECKS = {
  success: ["", "Checks passed"],
  failure: ["danger", "Checks failed"],
  pending: ["attention", "Checks still running"],
  unknown: ["muted", "Checks unknown"],
};

/** @param {import("../api.js").Release} release */
const releaseTitle = release => `${release.ref ?? release.sha.slice(0, 7)} to ${destination(release)}`;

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
  /** @type {string | null} the state of the release drawn beside the list, once it's drawn */
  let drawnState = null;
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

  /**
   * Draws the lists. A refresh that can't load them throws and leaves them as they were.
   * @param {boolean} [live]
   */
  async function loadList(live = false) {
    /** @type {[{ releases: import("../api.js").Release[] }, { gated: unknown[] }]} */
    let loaded;
    try {
      loaded = await Promise.all([listReleases({ product: product.slug }), getProduct(product.route)]);
    } catch (error) {
      if (live) throw error;
      if (alive) replace(listStatus, failure(/** @type {Error} */ (error).message));
      return;
    }
    if (!alive) return;
    const [{ releases }, { gated }] = loaded;
    const waiting = releases.filter(release => release.state === "pending");
    const earlier = releases.filter(release => release.state !== "pending");
    if (gated.length === 0 && releases.length === 0) {
      redraw(listStatus, [
        setupState(
          `Releases waiting for your approval before they go out, and the ones you've decided, for ${product.name}'s repositories.`,
          "No repositories are gated yet.",
          "the release gate",
          "release-gate.md",
        ),
      ]);
      redraw(lists, []);
      if (releaseId === null) replace(detail);
      return;
    }
    redraw(listStatus, []);
    redraw(lists, [
      panel(
        "waiting-title",
        "Waiting",
        stackedTable(
          [{ text: "Release" }, { text: "Repository" }, { text: "Waiting", class: "cs-num" }],
          waiting.length ? waiting.map(release => row(release, false)) : emptyRow(3, "Nothing is waiting to go out."),
        ),
      ),
      earlier.length > 0 &&
        panel(
          "earlier-title",
          "Earlier",
          stackedTable(
            [{ text: "Release" }, { text: "Repository" }, { text: "State" }, { text: "Date", class: "cs-num" }],
            earlier.map(release => row(release, true)),
          ),
        ),
    ]);
  }

  /** @param {boolean} [finish] whether a waiting release asks Engage to finish its approval, which only a fresh draw does */
  async function drawDetail(finish = true) {
    drawnState = null;
    root.classList.toggle("has-item", releaseId !== null);
    if (releaseId === null) {
      replace(detail, emptyState("Pick a release from the list to review it."));
      return;
    }
    const id = releaseId;
    replace(detail, loading("Loading the release…"));
    try {
      const response = await getRelease(id);
      if (!alive || id !== releaseId) return;
      showDetail(response, finish, true);
    } catch (error) {
      if (alive && id === releaseId) replace(detail, failure(/** @type {Error} */ (error).message));
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof getRelease>>} response
   * @param {boolean} finish whether a waiting release asks Engage to finish its approval
   * @param {boolean} focus whether the release's heading takes focus
   */
  function showDetail({ release, approveUrl, pulls, checks, redeploy, reason }, finish, focus) {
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
        redeploy && fact("Redeploy", `This commit is already released to ${environmentName(release.environment)}.`),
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
    const checking = finish && release.state === "pending" && Boolean(approveUrl);
    if (release.state !== "pending") forgetApproving(release.id);
    const decision = release.state === "pending" ? decisionPanel(release, approveUrl, status, checking) : null;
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
      decision
        ? decision.panel
        : panel("outcome-title", "Outcome", h("p", { class: "panel-body" }, `This release was ${release.state}.`), {
            scroll: false,
          }),
      status,
    );
    drawnState = release.state;
    if (focus) heading.focus();
    if (checking && decision) finishApproval(release.id, status, false, decision.reveal);
  }

  /** Whether the open release is mid-decision: a note being written, a rejection being confirmed, or an approval settling. */
  const deciding = () =>
    Boolean(detail.querySelector(".confirm, [role=status]")) ||
    Boolean(/** @type {HTMLTextAreaElement | null} */ (detail.querySelector("textarea"))?.value.trim());

  /** Redraws the open release when it was decided somewhere else, unless it's mid-decision here. */
  async function refreshOpen() {
    const id = releaseId;
    if (id === null || drawnState === null || deciding()) return;
    const response = await getRelease(id);
    if (!alive || id !== releaseId || drawnState === null || deciding()) return;
    if (response.release.state !== drawnState) showDetail(response, false, detail.contains(document.activeElement));
  }

  /**
   * Asks Engage to finish the approval Coraxia may now hold. It runs once for each draw of a waiting release, and
   * again only when the owner presses Check again. Until it settles the Decide panel says it's confirming, not offering
   * to approve. Coming back from Coraxia, it asks a few more times before saying the approval hasn't arrived.
   * @param {string} releaseId
   * @param {HTMLElement} status
   * @param {boolean} asked whether the owner asked, so "not approved yet" is worth saying
   * @param {() => void} reveal shows the Decide panel's buttons
   * @param {number} [attempt]
   */
  async function finishApproval(releaseId, status, asked, reveal, attempt = 1) {
    if (asked) replace(status, loading("Checking Coraxia's approval…"));
    try {
      await decideRelease(releaseId, "approve", "");
      forgetApproving(releaseId);
      replace(status);
      await Promise.all([loadList(), drawDetail(false)]);
      refreshNow();
    } catch (error) {
      if (!alive || releaseId !== releaseIdNow()) return;
      const { code, message } = /** @type {Error & { code?: string }} */ (error);
      if (code === "release-not-pending") {
        forgetApproving(releaseId);
        replace(status);
        await Promise.all([loadList(), drawDetail(false)]);
        refreshNow();
        return;
      }
      const again = guarded(h("button", { type: "button", class: "cs-button" }, "Check again"), () =>
        finishApproval(releaseId, status, true, reveal),
      );
      if (code === "release-not-approved-in-coraxia" && !asked) {
        if (cameBackFromCoraxia(releaseId) && attempt < RETRIES) {
          await new Promise(resolve => setTimeout(resolve, RETRY_MS));
          if (alive && releaseId === releaseIdNow()) finishApproval(releaseId, status, false, reveal, attempt + 1);
          return;
        }
        reveal();
        if (cameBackFromCoraxia(releaseId)) {
          forgetApproving(releaseId);
          replace(
            status,
            failure(
              "Coraxia hasn't recorded an approval for this release yet. If you approved it, check again in a moment; if not, approve it in Coraxia.",
            ),
            again,
          );
        } else replace(status);
        return;
      }
      reveal();
      replace(status, failure(message), again);
    }
  }

  const releaseIdNow = () => releaseId;

  /**
   * @param {import("../api.js").Release} release
   * @param {string | null} approveUrl
   * @param {HTMLElement} status
   * @param {boolean} checking whether an approval is being confirmed, so the buttons wait until it settles
   * @returns {{ panel: HTMLElement, reveal: () => void }}
   */
  function decisionPanel(release, approveUrl, status, checking) {
    const note = h("textarea", {
      class: "cs-input",
      id: "release-note",
      name: "note",
      rows: "3",
      maxlength: String(NOTE_MAX),
    });
    const actions = h("div", { class: "buttons dock" });
    const rejectNow = async () => {
      replace(status);
      try {
        await decideRelease(release.id, "reject", note.value.trim());
        await Promise.all([loadList(), drawDetail()]);
        refreshNow();
      } catch (error) {
        replace(status, failure(/** @type {Error} */ (error).message));
        status.scrollIntoView({ block: "nearest" });
      }
    };
    const approve = approveUrl
      ? h("a", { class: "cs-button cs-attention", href: approveUrl }, "Approve in Coraxia")
      : null;
    approve?.addEventListener("click", () => {
      try {
        sessionStorage.setItem(approvingKey(release.id), String(Date.now()));
      } catch {}
    });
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
    const reveal = () => replace(actions, approve, reject);
    if (checking) replace(actions, loading("Confirming Coraxia's approval…"));
    else reveal();
    const decide = panel(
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
    return { panel: decide, reveal };
  }

  loadList();
  drawDetail();
  const stop = onRefresh(() => Promise.all([loadList(true), refreshOpen()]));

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
      stop();
    },
  };
}
