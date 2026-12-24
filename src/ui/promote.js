import { promotePart, promotePartToAlpha } from "./api.js";
import { failure, guarded, h, link, replace } from "./dom.js";
import { refreshNow } from "./live.js";

/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {import("./api.js").Release} Release
 */

/**
 * @typedef {{ kind: string, label: string, title: string, warning: string, tag: string, waiting: Release | undefined, start: typeof promotePart }} Promotion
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
 * Asks before promoting. A modal dialog keeps focus inside it and closes on Escape.
 * @param {{ slug: string, part: PartSignal, promotion: Promotion, opener: HTMLElement }} options
 */
function confirmPromote({ slug, part, promotion, opener }) {
  const { kind, label, tag, start } = promotion;
  const title = h("h2", { class: "cs-heading", id: `${kind}-title-${part.id}` }, promotion.title);
  const status = h("div", { class: "status" });
  const cancel = h("button", { type: "button", class: "cs-button" }, "Cancel");
  const confirm = h("button", { type: "button", class: "cs-button cs-primary" }, label);
  const dialog = h(
    "dialog",
    { class: "promote-dialog", "aria-labelledby": title.id },
    title,
    h("p", null, promotion.warning),
    status,
    h("div", { class: "buttons" }, confirm, cancel),
  );
  const close = () => {
    dialog.close();
    dialog.remove();
    if (opener.isConnected) opener.focus();
  };
  cancel.addEventListener("click", close);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });
  guarded(confirm, async () => {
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
      confirm.remove();
      cancel.textContent = "Close";
      return;
    }
    close();
    refreshNow();
  });
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

/**
 * The button to promote, or once that promotion is waiting, the link to approve it in Coraxia.
 * @param {{ slug: string, hub: string, part: PartSignal, promotion: Promotion }} options
 */
function control({ slug, hub, part, promotion }) {
  const { kind, label, tag, waiting } = promotion;
  const about = kind === "alpha" ? ` ${tag} to Alpha for ${part.name}` : ` ${tag} for ${part.name}`;
  const spoken = () => h("span", { class: "visually-hidden" }, about);
  if (waiting)
    return h(
      "span",
      { class: "promote", [`data-${kind}`]: part.id },
      waiting.approveUrl &&
        h(
          "a",
          { class: "cs-button cs-small cs-attention", href: waiting.approveUrl },
          kind === "alpha" ? "Approve Alpha in Coraxia" : "Approve in Coraxia",
          spoken(),
        ),
      link(`${hub}/releases/${encodeURIComponent(waiting.id)}`, "View release", spoken()),
    );
  const button = h(
    "button",
    { type: "button", class: "cs-button cs-small", [`data-${kind}`]: part.id },
    label,
    h("span", { class: "visually-hidden" }, ` ${tag} for ${part.name}`),
  );
  button.addEventListener("click", () => confirmPromote({ slug, part, promotion, opener: button }));
  return h("span", { class: "promote" }, button);
}

/**
 * What a part's beta offers: promoting it to everyone. Nothing when there's no beta, or the part can't be promoted from
 * Engage.
 * @param {{ slug: string, hub: string, part: PartSignal, releases: Release[] }} options
 */
export function promoteControl({ slug, hub, part, releases }) {
  if (!part.beta || !part.promoteRepo) return null;
  const tag = part.beta.version;
  return control({
    slug,
    hub,
    part,
    promotion: {
      kind: "promote",
      label: "Promote",
      title: `Promote ${tag}?`,
      warning:
        "Google Play production is updated only if it's switched on for this product; otherwise this updates GitHub and the website.",
      tag,
      waiting: waitingFor(releases, "promoteTag", part.promoteRepo, tag),
      start: promotePart,
    },
  });
}

/**
 * Sending a part's newest approved release to its closed test, for a part that has one. It doesn't need a beta: testers
 * can be behind what everyone has.
 * @param {{ slug: string, hub: string, part: PartSignal, releases: Release[] }} options
 */
export function alphaControl({ slug, hub, part, releases }) {
  if (!part.alpha) return null;
  const { repo, version: tag } = part.alpha;
  return control({
    slug,
    hub,
    part,
    promotion: {
      kind: "alpha",
      label: "Promote to Alpha",
      title: `Promote ${tag} to Alpha?`,
      warning:
        "This sends it to the closed test on Google Play. Testers get it once you've approved it and Google has reviewed it.",
      tag,
      waiting: waitingFor(releases, "alphaTag", repo, tag),
      start: promotePartToAlpha,
    },
  });
}
