import { promotePart } from "./api.js";
import { failure, guarded, h, link, replace } from "./dom.js";
import { refreshNow } from "./live.js";

/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {import("./api.js").Release} Release
 */

const WARNING =
  "Google Play production is updated only if it's switched on for this product; otherwise this updates GitHub and the website.";

/**
 * The pending Promote release for a part's beta, if one is waiting.
 * @param {PartSignal} part
 * @param {Release[]} releases
 */
export const waitingPromote = (part, releases) =>
  part.beta && part.promoteRepo
    ? releases.find(
        release =>
          release.state === "pending" &&
          release.promoteTag === part.beta?.version &&
          release.repo.toLowerCase() === part.promoteRepo?.toLowerCase(),
      )
    : undefined;

/**
 * Asks before releasing a beta to everyone. A modal dialog keeps focus inside it and closes on Escape.
 * @param {{ slug: string, part: PartSignal, tag: string, opener: HTMLElement }} options
 */
function confirmPromote({ slug, part, tag, opener }) {
  const title = h("h2", { class: "cs-heading", id: `promote-title-${part.id}` }, `Release ${tag} to everyone?`);
  const status = h("div", { class: "status" });
  const cancel = h("button", { type: "button", class: "cs-button" }, "Cancel");
  const confirm = h("button", { type: "button", class: "cs-button cs-primary" }, "Release to everyone");
  const dialog = h(
    "dialog",
    { class: "promote-dialog", "aria-labelledby": title.id },
    title,
    h("p", null, WARNING),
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
      result = await promotePart(slug, part.id);
    } catch (error) {
      replace(status, failure(/** @type {Error} */ (error).message));
      return;
    }
    if (!result.started && !result.release) {
      replace(
        status,
        h("p", { role: "status" }, `Release to everyone already started for ${tag}. Waiting for GitHub.`),
      );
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
 * What a part's beta offers: the button to release it to everyone, or once that Promote is waiting, the link to approve
 * it in Coraxia. Nothing when there's no beta, or the part can't be promoted from Engage.
 * @param {{ slug: string, hub: string, part: PartSignal, releases: Release[] }} options
 */
export function promoteControl({ slug, hub, part, releases }) {
  const beta = part.beta;
  if (!beta) return null;
  const waiting = waitingPromote(part, releases);
  if (waiting)
    return h(
      "span",
      { class: "promote", "data-promote": part.id },
      waiting.approveUrl &&
        h(
          "a",
          { class: "cs-button cs-small cs-attention", href: waiting.approveUrl },
          "Approve in Coraxia",
          h("span", { class: "visually-hidden" }, ` ${beta.version} for ${part.name}`),
        ),
      link(
        `${hub}/releases/${encodeURIComponent(waiting.id)}`,
        "View release",
        h("span", { class: "visually-hidden" }, ` ${beta.version} for ${part.name}`),
      ),
    );
  if (!part.promoteRepo) return null;
  const button = h(
    "button",
    { type: "button", class: "cs-button cs-small", "data-promote": part.id },
    "Release to everyone",
    h("span", { class: "visually-hidden" }, ` ${beta.version} for ${part.name}`),
  );
  button.addEventListener("click", () => confirmPromote({ slug, part, tag: beta.version, opener: button }));
  return h("span", { class: "promote" }, button);
}
