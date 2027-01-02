import { h } from "./dom.js";

const MESSAGE = "You've been signed out. What's here may be out of date.";
const NEW_TAB = "Sign in in a new tab, so what you've written stays here.";
const TEXT_FIELDS = "textarea, input:not([type]), input[type=text], input[type=email], input[type=url]";

let signedOut = false;
/** @type {Set<() => void>} */
const listeners = new Set();

export const isSignedOut = () => signedOut;

/** @param {boolean} next */
export function setSignedOut(next) {
  if (next === signedOut) return;
  signedOut = next;
  for (const listener of listeners) listener();
}

/**
 * The notice over the page while the sign-in has expired. Only its message is an alert, so that rewording the rest as
 * you type announces nothing.
 * @param {HTMLElement} main where something half-written would be lost by a reload
 */
export function signedOutNotice(main) {
  const alert = h("p", { role: "alert" });
  const note = h("p", { class: "signed-out-note", id: "signed-out-note" });
  const signIn = h("a", { class: "cs-button", "aria-describedby": note.id }, "Sign in again");
  const root = h("div", { class: "signed-out" }, h("div", { class: "signed-out-words" }, alert, note));

  // Whether or not it's on screen: a closed panel keeps what was written in it.
  const halfWritten = () =>
    [.../** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement>} */ (main.querySelectorAll(TEXT_FIELDS))].some(
      field => field.value !== field.defaultValue,
    );

  function word() {
    if (!signedOut) return;
    const keep = halfWritten();
    note.textContent = keep ? NEW_TAB : "";
    signIn.setAttribute("href", location.pathname + location.search);
    for (const [name, value] of [
      ["target", "_blank"],
      ["rel", "noopener"],
    ])
      if (keep) signIn.setAttribute(name, value);
      else signIn.removeAttribute(name);
  }

  signIn.addEventListener("click", event => {
    word();
    if (signIn.target || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    location.reload();
  });

  listeners.add(() => {
    root.classList.toggle("banner", signedOut);
    alert.textContent = signedOut ? MESSAGE : "";
    if (signedOut) root.append(signIn);
    else {
      signIn.remove();
      note.textContent = "";
    }
    word();
  });
  document.addEventListener("input", word);
  document.addEventListener("click", word);

  return { root, word };
}
