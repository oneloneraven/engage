import { decideRelease, getCounts, getProduct, getRelease, listReleases } from "../api.js";
import { emptyRow, fact, panel, pill, stackedTable, table } from "../components.js";
import { emptyState, failure, guarded, h, link, loading, replace, setupState } from "../dom.js";
import { environments } from "../environments.js";
import { destination, environmentName, formatDay, formatTime } from "../format.js";
import { onRefresh, redraw, refreshNow } from "../live.js";
import { onStarted } from "../promotions-started.js";
import {
  approveLink,
  checkAgain,
  dismissButton,
  finishApproval,
  follow,
  hasAsked,
  isTracked,
  latest,
  onProgress,
  problemWith,
  progressOf,
  progressSteps,
  runLink,
  redrawRelease,
  stateWord,
  versionOf,
  withFinished,
} from "../release-progress.js";

const NOTE_MAX = 1000;

/** @type {Record<"success" | "failure" | "pending" | "unknown", [import("../format.js").Tone, string]>} */
const CHECKS = {
  success: ["", "Checks passed"],
  failure: ["danger", "Checks failed"],
  pending: ["attention", "Checks still running"],
  unknown: ["muted", "Checks unknown"],
};

/** @param {import("../api.js").Release} release */
const releaseTitle = release => `${versionOf(release)} to ${destination(release)}`;

/** @param {import("../api.js").Release} release */
const stateOf = ({ state, outcome, dismissedAt }) => `${state} ${outcome ?? ""} ${dismissedAt ? "dismissed" : ""}`;

/**
 * What's in each of a product's environments and what's next, then the history, with the release open beside it.
 * @param {HTMLElement} container
 * @param {import("../router.js").RouteContext} context its params start at the release id
 * @param {{ product: { slug: string, name: string, route: string }, base: string }} options
 * @returns {import("../router.js").Page}
 */
export function releasesPage(container, context, { product, base }) {
  document.title = `Releases – ${product.name} – Engage`;
  let releaseId = context.params[0] || null;
  let alive = true;
  /** @type {string | null} what has become of the release drawn beside the list, once it's drawn */
  let drawnState = null;
  /** @type {import("../api.js").Release[]} */
  let listed = [];
  /** @type {import("../api.js").Release[]} every release of this product that needs you or is on its way out */
  let active = [];
  /** @type {import("../api.js").PartSignal[]} */
  let parts = [];
  /** @type {import("../api.js").Release | null} the release drawn beside the list */
  let open = null;
  /** @type {(() => void) | null} redraws what has become of the open release, and nothing else of it */
  let drawDecision = null;
  const now = h("div", { class: "release-environments" });
  const lists = h("div", { class: "release-lists" });
  const listStatus = h("div", { class: "status" }, loading());
  const detail = h("div", { class: "release-detail" });
  const root = h("div", { class: "releases" }, listStatus, now, lists, detail);
  container.append(root);

  /** @param {import("../api.js").Release} release */
  const row = release =>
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
      h("td", null, stateWord(release)),
      h("td", { class: "cs-num muted" }, formatDay(release.endedAt ?? release.decidedAt ?? release.createdAt)),
    );

  function history() {
    const decided = listed.map(latest).filter(release => release.state !== "pending");
    return panel(
      "history-title",
      "History",
      stackedTable(
        [{ text: "Release" }, { text: "Repository" }, { text: "State" }, { text: "Date", class: "cs-num" }],
        decided.length ? decided.map(row) : emptyRow(4, "Nothing has gone out yet."),
      ),
    );
  }

  const environmentPanel = () =>
    environments({
      product,
      base,
      parts,
      active: withFinished(active).filter(release => release.product === product.slug),
      open: releaseId,
    });

  const followShown = () => follow(open ? [...active, open] : active);

  /**
   * Draws the lists. A refresh that can't load them throws and leaves them as they were.
   * @param {boolean} [live]
   */
  async function loadList(live = false) {
    /** @type {[{ releases: import("../api.js").Release[] }, { releases: import("../api.js").Release[] }, { gated: unknown[] }, import("../api.js").Counts]} */
    let loaded;
    try {
      loaded = await Promise.all([
        listReleases({ product: product.slug }),
        listReleases({ state: "active" }),
        getProduct(product.route),
        getCounts(),
      ]);
    } catch (error) {
      if (live) throw error;
      if (alive) replace(listStatus, failure(/** @type {Error} */ (error).message));
      return;
    }
    if (!alive) return;
    const [{ releases }, out, { gated }, counts] = loaded;
    listed = releases;
    active = out.releases;
    parts = counts.byProduct[product.slug]?.signals?.parts ?? [];
    redraw(now, parts.length || active.length ? [environmentPanel()] : []);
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
    redraw(lists, [history()]);
    followShown();
  }

  /** @param {boolean} [finish] whether a waiting release asks Engage to finish its approval, which only a fresh draw does */
  async function drawDetail(finish = true) {
    drawnState = null;
    open = null;
    drawDecision = null;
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
    if (finish && release.state === "pending" && approveUrl && !hasAsked(release.id))
      finishApproval(release.id, { expected: false });
    const decision = h("div", { class: "release-decision" });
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
                  : release.environment === "infra"
                    ? "No pull requests found that change the infrastructure since the last time it was approved."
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
      decision,
    );
    open = release;
    drawDecision = decisionDrawer({ ...release, approveUrl }, decision);
    drawDecision();
    followShown();
    if (focus) heading.focus();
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
    if (stateOf(latest(response.release)) !== drawnState)
      showDetail(response, false, detail.contains(document.activeElement));
  }

  /**
   * Draws what has become of a release, or the choice to make, into `slot`. Called again, it changes only what its
   * progress changes, so a note being written stays.
   * @param {import("../api.js").Release} release
   * @param {HTMLElement} slot
   * @returns {() => void}
   */
  function decisionDrawer(release, slot) {
    const status = h("div", { class: "status" });
    const choice = release.state === "pending" ? decisionPanel(release, status) : null;
    return () => {
      const now = latest(release);
      drawnState = stateOf(now);
      if (now.state !== "pending" || !choice) {
        redraw(slot, [outcomePanel(now)]);
        return;
      }
      if (!slot.contains(choice.panel)) replace(slot, choice.panel, status);
      choice.show(progressOf(now) === "confirming");
      const problem = problemWith(release.id);
      replace(status, problem && failure(problem), problem && checkAgain(release));
    };
  }

  /** @param {import("../api.js").Release} release */
  function outcomePanel(release) {
    const failed = release.outcome === "failed";
    return panel(
      "outcome-title",
      "Outcome",
      h(
        "div",
        { class: "panel-body" },
        isTracked(release) ? progressSteps(release) : h("p", null, `This release was ${release.state}.`),
        failed && h("div", { class: "row-actions" }, runLink(release), !release.dismissedAt && dismissButton(release)),
      ),
      { scroll: false },
    );
  }

  /**
   * @param {import("../api.js").Release} release
   * @param {HTMLElement} status
   * @returns {{ panel: HTMLElement, show: (confirming: boolean) => void }}
   */
  function decisionPanel(release, status) {
    const { approveUrl } = release;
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
    const approve = approveUrl ? approveLink(release, "Approve in Coraxia", { small: false }) : null;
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
    /** @type {boolean | null} */
    let shown = null;
    const show = (/** @type {boolean} */ confirming) => {
      if (confirming === shown) return;
      shown = confirming;
      if (confirming) replace(actions, loading("Confirming Coraxia's approval…"));
      else replace(actions, approve, reject);
    };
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
    return { panel: decide, show };
  }

  loadList();
  drawDetail();
  const stopStarted = onStarted(() => {
    if (parts.length || active.length) redraw(now, [environmentPanel()]);
  });
  const stop = onRefresh(() => Promise.all([loadList(true), refreshOpen()]));
  const stopProgress = onProgress(id => {
    redrawRelease(now, [environmentPanel()], id);
    redraw(lists, [history()]);
    if (id === releaseId) drawDecision?.();
  });

  return {
    update(next) {
      const nextId = next.params[0] || null;
      if (nextId === releaseId) return;
      releaseId = nextId;
      if (now.firstChild) redraw(now, [environmentPanel()]);
      if (lists.firstChild) redraw(lists, [history()]);
      drawDetail();
    },
    destroy() {
      alive = false;
      stop();
      stopProgress();
      stopStarted();
    },
  };
}
