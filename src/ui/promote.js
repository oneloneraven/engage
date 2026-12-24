import { promotePart, promotePartToAlpha } from "./api.js";
import { failure, guarded, h, link, replace } from "./dom.js";
import { refreshNow } from "./live.js";
import { alphaChanges, productionChanges } from "./promotions.js";

/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {import("./api.js").Release} Release
 */

/**
 * Somewhere a version can be released: what that changes, the request that starts it, and its release once one is
 * waiting for approval.
 * @typedef {{ kind: "alpha" | "production", name: string, tag: string, changes: import("./promotions.js").Changes, waiting: Release | undefined, start: typeof promotePart }} Target
 */

/**
 * The pending release of a repository that promotes this tag, if one is waiting.
 * @param {Release[]} releases
 * @param {"promoteTag" | "alphaTag"} field
 * @param {string} repo
 * @param {string} tag
 */
const waitingFor = (releases, field, repo, tag) =>
  releases.find(
    release =>
      release.state === "pending" && release[field] === tag && release.repo.toLowerCase() === repo.toLowerCase(),
  );

/**
 * Where a part's newest approved version can go from here: its closed test, production, both or neither.
 * @param {string} slug
 * @param {PartSignal} part
 * @param {Release[]} releases
 * @returns {Target[]}
 */
function targetsOf(slug, part, releases) {
  /** @type {Target[]} */
  const targets = [];
  if (part.alpha) {
    const { repo, version: tag } = part.alpha;
    targets.push({
      kind: "alpha",
      name: "Alpha",
      tag,
      changes: alphaChanges(part, tag),
      waiting: waitingFor(releases, "alphaTag", repo, tag),
      start: promotePartToAlpha,
    });
  }
  if (part.beta && part.promoteRepo) {
    const tag = part.beta.version;
    targets.push({
      kind: "production",
      name: "Production",
      tag,
      changes: productionChanges(slug, part, tag),
      waiting: waitingFor(releases, "promoteTag", part.promoteRepo, tag),
      start: promotePart,
    });
  }
  return targets;
}

/**
 * Asks where a version should go, saying what each choice changes. A modal dialog keeps focus inside it and closes on
 * Escape.
 * @param {{ slug: string, part: PartSignal, targets: Target[], opener: HTMLElement }} options
 */
function choosePromotion({ slug, part, targets, opener }) {
  const title = h("h2", { class: "cs-heading", id: `promote-title-${part.id}` }, `Promote ${targets[0].tag}`);
  const status = h("div", { class: "status" });
  const cancel = h("button", { type: "button", class: "cs-button" }, "Cancel");
  const close = () => {
    dialog.close();
    dialog.remove();
    if (opener.isConnected) opener.focus();
  };

  /** @param {Target} target */
  const choice = ({ kind, name, tag, changes, start }) => {
    const label = `Release to ${name}`;
    const button = h("button", { type: "button", class: "cs-button" }, label);
    guarded(button, async () => {
      replace(status);
      let result;
      try {
        result = await start(slug, part.id);
      } catch (error) {
        replace(status, failure(/** @type {Error} */ (error).message));
        return;
      }
      if (!result.started && !result.release) {
        replace(status, h("p", { role: "status" }, `${label} already started for ${tag}. Waiting for GitHub.`));
        button.remove();
        cancel.textContent = "Close";
        cancel.focus();
        return;
      }
      close();
      refreshNow();
    });
    return h(
      "section",
      { class: "promote-choice", "data-target": kind, "aria-labelledby": `promote-${kind}-${part.id}` },
      h("h3", { id: `promote-${kind}-${part.id}` }, name),
      h(
        "dl",
        null,
        changes.map(([where, what]) => h("div", null, h("dt", null, where), h("dd", null, what))),
      ),
      button,
    );
  };

  const dialog = h(
    "dialog",
    { class: "promote-dialog", "aria-labelledby": title.id },
    title,
    targets.map(choice),
    status,
    h(
      "div",
      { class: "promote-foot" },
      h("p", { class: "muted" }, "Nothing goes out until you approve it in Coraxia."),
      cancel,
    ),
  );
  cancel.addEventListener("click", close);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

/**
 * What can be done with a part's newest version: a button to promote it, or once a promotion is waiting, the link to
 * approve it in Coraxia. The note says what the button can't: where a waiting one is going, or which version would go
 * when there's no beta to show. Null when Engage can't promote the part.
 * @param {{ slug: string, hub: string, part: PartSignal, releases: Release[] }} options
 */
export function promoteControl({ slug, hub, part, releases }) {
  const targets = targetsOf(slug, part, releases);
  if (!targets.length) return null;
  const going = targets.find(target => target.waiting);
  if (going?.waiting) {
    const { waiting, name, tag } = going;
    const about = () => h("span", { class: "visually-hidden" }, ` ${tag} to ${name} for ${part.name}`);
    return {
      action:
        waiting.approveUrl &&
        h(
          "span",
          { class: "promote" },
          h("a", { class: "cs-button cs-small cs-attention", href: waiting.approveUrl }, "Approve in Coraxia", about()),
        ),
      note: link(
        `${hub}/releases/${encodeURIComponent(waiting.id)}`,
        part.beta ? `Going to ${name}` : `${tag} going to ${name}`,
        h("span", { class: "visually-hidden" }, ` for ${part.name}`),
      ),
    };
  }
  const [{ tag }] = targets;
  const button = h(
    "button",
    { type: "button", class: "cs-button cs-small", "data-promote": part.id },
    "Promote",
    h("span", { class: "visually-hidden" }, ` ${tag} for ${part.name}`),
  );
  button.addEventListener("click", () => choosePromotion({ slug, part, targets, opener: button }));
  return {
    action: h("span", { class: "promote" }, button),
    note: part.beta ? null : h("span", { class: "cell-text" }, `${tag} can go to Alpha`),
  };
}
