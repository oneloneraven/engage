import { promotePart, promotePartToAlpha } from "./api.js";
import { failure, guarded, h, link, loading, replace } from "./dom.js";
import { refreshNow } from "./live.js";
import { alphaChanges, alphaText, productionChanges, untestedText } from "./promotions.js";

/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {import("./api.js").Release} Release
 */

/**
 * Somewhere a version can be released: what that changes, the request that starts it, and its release once one is
 * waiting for approval. A target that isn't open can't take the version now, and `state` says why. `untested` is why
 * releasing there needs a second look: testers haven't had the version.
 * @typedef {{ kind: "alpha" | "production", name: string, tag: string, open: boolean, state: string | null, untested: string | null, changes: import("./promotions.js").Changes, waiting: Release | undefined, start: typeof promotePart }} Target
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
      open: part.alpha.status !== "released" && part.alpha.status !== "in-review",
      state: alphaText(part.alpha),
      untested: null,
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
      open: true,
      state: null,
      untested: part.alpha ? untestedText(part.alpha) : null,
      changes: productionChanges(slug, part, tag),
      waiting: waitingFor(releases, "promoteTag", part.promoteRepo, tag),
      start: promotePart,
    });
  }
  return targets;
}

/**
 * Asks where a version should go, saying what each choice changes, and asks again before releasing to production one
 * that testers haven't had. A modal dialog keeps focus inside it and closes on Escape.
 * @param {{ slug: string, part: PartSignal, targets: Target[], opener: HTMLElement }} options
 */
function choosePromotion({ slug, part, targets, opener }) {
  const title = h("h2", { class: "cs-heading", id: `promote-title-${part.id}` });
  const body = h("div", { class: "promote-body" });
  const status = h("div", { class: "status" });
  const cancel = h("button", { type: "button", class: "cs-button" }, "Cancel");
  const close = () => {
    dialog.close();
    dialog.remove();
    if (opener.isConnected) opener.focus();
  };

  /** @param {import("./dom.js").Child} message */
  const say = message => {
    if (!status.isConnected) body.append(status);
    replace(status, message);
    status.scrollIntoView({ block: "nearest" });
  };

  /**
   * Says how it's going right after the buttons that were pressed, where a phone shows it.
   * @param {Target} target
   * @param {HTMLButtonElement} button
   * @param {{ skipAlpha?: boolean }} [options]
   */
  const release = async ({ name, tag, start }, button, options) => {
    (button.closest(".buttons") ?? button).after(status);
    say(loading(`Starting the release to ${name}…`));
    let result;
    try {
      result = await start(slug, part.id, options);
    } catch (error) {
      say(failure(/** @type {Error} */ (error).message));
      return;
    }
    if (!result.started && !result.release) {
      say(h("p", { role: "status" }, `Release to ${name} already started for ${tag}. Waiting for GitHub.`));
      button.remove();
      cancel.textContent = "Close";
      cancel.focus({ preventScroll: true });
      return;
    }
    close();
    refreshNow();
  };

  /** @param {Target} target */
  const confirmUntested = target => {
    const { tag, untested } = target;
    title.textContent = `Release ${tag} to Production without testing it in Alpha?`;
    const tick = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox" }));
    const confirm = /** @type {HTMLButtonElement} */ (
      h("button", { type: "button", class: "cs-button cs-destructive", disabled: true }, "Release to Production")
    );
    tick.addEventListener("change", () => {
      confirm.disabled = !tick.checked;
    });
    guarded(confirm, () => release(target, confirm, { skipAlpha: true }));
    const back = h("button", { type: "button", class: "cs-button" }, "Back");
    back.addEventListener("click", () => {
      choose();
      cancel.focus();
    });
    replace(
      body,
      h(
        "div",
        { class: "promote-warning" },
        h("p", null, h("strong", null, untested)),
        h("p", null, "Everyone gets it. Only do this for an urgent fix."),
      ),
      h("label", { class: "promote-tick" }, tick, ` Release ${tag} to Production without Alpha`),
      h("div", { class: "buttons" }, confirm, back),
    );
    tick.focus();
  };

  /** @param {Target} target */
  const choice = target => {
    const { kind, name, changes, open, state, untested } = target;
    const id = `promote-${kind}-${part.id}`;
    const button = /** @type {HTMLButtonElement} */ (
      h("button", { type: "button", class: "cs-button" }, `Release to ${name}`)
    );
    if (untested) button.addEventListener("click", () => confirmUntested(target));
    else guarded(button, () => release(target, button));
    return h(
      "section",
      { class: "promote-choice", "data-target": kind, "aria-labelledby": id },
      h("h3", { id }, name),
      state && h("p", { class: "promote-state" }, state),
      untested && h("p", { class: "promote-state amber" }, untested),
      open && [
        h(
          "dl",
          null,
          changes.map(([where, what]) => h("div", null, h("dt", null, where), h("dd", null, what))),
        ),
        button,
      ],
    );
  };

  const choose = () => {
    title.textContent = `Promote ${targets[0].tag}`;
    replace(body, ...targets.map(choice));
  };

  const dialog = h(
    "dialog",
    { class: "promote-dialog", "aria-labelledby": title.id },
    title,
    body,
    h(
      "div",
      { class: "promote-foot" },
      h("p", { class: "muted" }, "Nothing goes out until you approve it in Coraxia."),
      cancel,
    ),
  );
  choose();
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
 * when there's no beta to show, or that Google is reviewing one. Null when there's nothing to say or do.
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
  if (!targets.some(target => target.open)) {
    const review = part.alpha?.status === "in-review" && part.alpha.review;
    return review ? { action: null, note: h("span", { class: "cell-text" }, `${review} in review for Alpha`) } : null;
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
