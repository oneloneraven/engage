import {
  approveTestimonial,
  createExcerpt,
  createIssue,
  deleteItem,
  getIssueDraft,
  getItem,
  patchItem,
  sendReply,
  withdrawTestimonial,
} from "../api.js";
import { fact, panel } from "../components.js";
import { failure, guarded, h, icon, loading, replace } from "../dom.js";
import { formatSize, formatTime, itemHeading, kindLabel, senderName, sourceLabel } from "../format.js";
import { STAR_ICON } from "../message-row.js";
import { isPhone, onLayoutChange } from "../phone.js";
import { openSheet } from "../sheet.js";

/** @typedef {import("../api.js").ItemDetail} ItemDetail */

const NO_CONTACT = "They didn't leave an email address, so you can't reply.";
const NO_CONSENT = "No consent to quote";
const BACK_ICON = ["M19 12H5", "M12 19l-7-7 7-7"];
const OPEN_ICON = ["m9 6 6 6-6 6"];
const GITHUB_MARK =
  "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.37A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z";
const ARCHIVE_ICON = ["M3 4h18v4H3z", "M5 8v11h14V8", "M10 12h4"];
const QUOTE_ICON = ["M4 18v-5c0-4 2-6.5 5-7.5", "M4 13h5v5H4z", "M14 18v-5c0-4 2-6.5 5-7.5", "M14 13h5v5h-5z"];
const DELETE_ICON = ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13", "M10 11v6", "M14 11v6"];
const MORE_ICON = ["M5 12h.01", "M12 12h.01", "M19 12h.01"];
const REPLY_MAX = 10_000;

/**
 * @param {string} text
 * @param {() => void} onClick
 * @param {string} [variant]
 */
function button(text, onClick, variant = "") {
  const element = h("button", { type: "button", class: `cs-button${variant}` }, text);
  element.addEventListener("click", onClick);
  return element;
}

/** GitHub's mark, filled, for the actions that open or create a GitHub issue. */
function githubMark() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 16 16",
    width: "20",
    height: "20",
    fill: "currentColor",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", GITHUB_MARK);
  svg.append(path);
  return svg;
}

/**
 * A square button whose meaning its icon carries; its name stays its accessible name and tooltip.
 * @param {string} label
 * @param {string[] | SVGElement} paths
 * @param {string} [variant]
 */
const iconButton = (label, paths, variant = "") =>
  h(
    "button",
    { type: "button", class: `cs-button icon-button${variant}`, title: label },
    Array.isArray(paths) ? icon(...paths) : paths,
    h("span", { class: "visually-hidden" }, label),
  );

/**
 * @param {string} id
 * @param {string} label
 * @param {HTMLElement} control
 */
const labelled = (id, label, control) =>
  h("div", { class: "cs-field" }, h("label", { class: "cs-label", for: id }, label), control);

/**
 * @param {Record<string, string>} authResult
 */
const authSentence = authResult => `SPF ${authResult.spf}, DKIM ${authResult.dkim}, DMARC ${authResult.dmarc}`;

/**
 * Mounts one item's header, actions and thread into a pane.
 * @param {HTMLElement} pane
 * @param {string} id
 * @param {{ backHref: string, openReply?: boolean, onChanged: () => void, onGone: () => void }} hooks
 * @returns {{ destroy: () => void }}
 */
export function mountItem(pane, id, hooks) {
  let alive = true;
  /** @type {ItemDetail | null} */
  let item = null;
  let confirmingDelete = false;
  let selectedText = "";
  /** @type {Set<string>} */
  const formattedOpen = new Set();
  /** @type {(() => void) | null} */
  let stopListening = null;

  const bar = h("div", { class: "message-bar" }, backLink());
  const reader = h("div", { class: "reader" }, loading("Loading the message…"));
  const foot = h("div", { class: "reply-slot" });
  replace(pane, bar, reader, foot);

  function backLink() {
    return h(
      "a",
      { class: "cs-button icon-button back", href: hooks.backHref, "data-link": "", title: "Back to the inbox" },
      icon(...BACK_ICON),
      h("span", { class: "visually-hidden" }, "Back to the inbox"),
    );
  }

  getItem(id)
    .then(loaded => {
      if (!alive) return;
      item = loaded;
      build();
      hooks.onChanged();
    })
    .catch(error => {
      if (alive) replace(reader, failure(error.message));
    });

  function build() {
    const header = h("header", { class: "item-header" });
    const toolbar = h("div", { class: "toolbar", role: "group", "aria-label": "Actions" });
    const toolbarNote = h("p", { class: "toolbar-note muted wide-only" });
    const productAdmin = h("div", { class: "product-admin" });
    const actionError = h("div", { class: "status" });
    const banner = h("div", { class: "banner-slot" });
    const details = h("div");
    const quotes = h("div");
    const thread = h("ol", { class: "thread", "aria-label": "Messages" });
    const attachments = h("div");

    const replyPanel = replyComposer(refresh);
    const draftPanel = issueDraftPanel(refresh, () => closePanel(draftPanel.root));
    const quotePanel = quoteComposer(refresh, () => closePanel(quotePanel.root));

    bar.append(toolbar);
    replace(
      reader,
      actionError,
      banner,
      header,
      productAdmin,
      draftPanel.root,
      quotePanel.root,
      thread,
      details,
      attachments,
      quotes,
    );
    replace(foot, replyPanel.root);

    document.addEventListener("selectionchange", onSelection);
    const stopLayout = onLayoutChange(drawToolbar);
    stopListening = () => {
      document.removeEventListener("selectionchange", onSelection);
      stopLayout();
    };

    function onSelection() {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const anchor = selection.anchorNode?.parentElement?.closest(".message.in");
      const focus = selection.focusNode?.parentElement?.closest(".message.in");
      const text = selection.toString().trim();
      if (anchor && anchor === focus && text) selectedText = text;
      else if (selection.isCollapsed && thread.contains(selection.anchorNode)) selectedText = "";
      else return;
      quotePanel.show(selectedText);
    }

    /** @param {string} message */
    const setError = message => replace(actionError, message ? failure(message) : null);

    /**
     * @param {() => Promise<unknown>} work
     */
    async function run(work) {
      setError("");
      try {
        await work();
      } catch (error) {
        setError(/** @type {Error} */ (error).message);
      }
    }

    async function refresh() {
      item = await getItem(id);
      if (!alive) return;
      draw();
      hooks.onChanged();
    }

    /** @param {import("../api.js").ItemDetail} next */
    function adopt(next) {
      item = next;
      draw();
      hooks.onChanged();
    }

    /** @param {HTMLElement} panel */
    function closePanel(panel) {
      panel.hidden = true;
      for (const opener of toolbar.querySelectorAll("button[aria-expanded]"))
        opener.setAttribute("aria-expanded", "false");
    }

    /** @param {HTMLElement} panel @param {HTMLButtonElement} opener */
    function togglePanel(panel, opener) {
      const open = panel.hidden;
      for (const other of [draftPanel.root, quotePanel.root]) other.hidden = true;
      panel.hidden = !open;
      for (const other of toolbar.querySelectorAll("button[aria-expanded]"))
        other.setAttribute("aria-expanded", "false");
      opener.setAttribute("aria-expanded", String(open));
      if (open) /** @type {HTMLElement | null} */ (panel.querySelector("textarea, input, button"))?.focus();
    }

    /**
     * A disabled action says why, in words, beside the toolbar, or under it in the phone's sheet.
     * @param {HTMLButtonElement} control
     * @param {string | null} reason
     * @param {string} reasonId
     */
    function withReason(control, reason, reasonId) {
      if (!reason) return null;
      control.disabled = true;
      control.setAttribute("aria-describedby", reasonId);
      return h("span", { class: "reason", id: reasonId }, `${reason}.`);
    }

    function drawToolbar() {
      if (!item) return;
      const current = item;
      const issueLabel = `View GitHub issue #${current.issueNumber}`;
      const issue = current.issueUrl
        ? h(
            "a",
            {
              class: "cs-button icon-button in-sheet",
              href: current.issueUrl,
              target: "_blank",
              rel: "noopener noreferrer",
              title: issueLabel,
            },
            githubMark(),
            h("span", { class: "visually-hidden" }, issueLabel),
          )
        : (() => {
            const opener = iconButton("Create GitHub issue", githubMark(), " in-sheet");
            opener.setAttribute("aria-expanded", String(!draftPanel.root.hidden));
            opener.addEventListener("click", async () => {
              togglePanel(draftPanel.root, opener);
              if (!draftPanel.root.hidden) await draftPanel.open(id);
            });
            return opener;
          })();
      const quote = iconButton("Quote", QUOTE_ICON, " in-sheet");
      quote.setAttribute("aria-expanded", String(!quotePanel.root.hidden));
      quote.addEventListener("click", () => {
        togglePanel(quotePanel.root, quote);
        quotePanel.show(selectedText);
      });
      const star = iconButton("Star", STAR_ICON);
      star.setAttribute("aria-pressed", String(current.starred));
      guarded(star, () => run(async () => adopt(await patchItem(id, { starred: !current.starred }))));
      const archive = guarded(iconButton(current.archivedAt ? "Unarchive" : "Archive", ARCHIVE_ICON), () =>
        run(async () => adopt(await patchItem(id, { archived: !current.archivedAt }))),
      );
      const consented = current.kind === "feedback" && current.quoteConsent;
      const remove = iconButton("Delete", DELETE_ICON, " cs-destructive");
      remove.addEventListener("click", () => {
        confirmingDelete = true;
        drawToolbar();
        /** @type {HTMLElement | null} */ (toolbar.querySelector("[data-keep]"))?.focus();
      });
      const more = iconButton("More actions", MORE_ICON);
      more.setAttribute("aria-haspopup", "dialog");
      more.addEventListener("click", moreActions);
      const reason = withReason(quote, consented ? null : NO_CONSENT, "reason-quote");
      replace(toolbarNote, reason);
      toolbarNote.hidden = !reason;
      replace(
        toolbar,
        !(confirmingDelete && isPhone()) &&
          h("span", { class: "icon-group" }, archive, star, issue, quote, isPhone() && more),
        toolbarNote,
        confirmingDelete ? deleteConfirmation() : h("span", { class: "push in-sheet" }, remove),
      );
    }

    /**
     * On a phone, the actions after Archive and Star are in a sheet, with the product's own links. Each presses the
     * toolbar's own button.
     */
    function moreActions() {
      const button = (/** @type {HTMLButtonElement} */ control, /** @type {() => void} */ close) => {
        const press = () => {
          close();
          control.click();
        };
        const attributes = { type: "button", class: "cs-button", disabled: control.disabled, onclick: press };
        return h("button", attributes, control.title);
      };
      const link = (/** @type {HTMLAnchorElement} */ control) =>
        h(
          "a",
          { class: "cs-button", href: control.href, target: "_blank", rel: control.rel },
          control.title || control.textContent,
        );
      openSheet("Message", close => [
        h(
          "div",
          { class: "sheet-list" },
          [...toolbar.querySelectorAll("button.in-sheet, a.in-sheet")].map(control =>
            control instanceof HTMLAnchorElement
              ? link(control)
              : button(/** @type {HTMLButtonElement} */ (control), close),
          ),
          toolbarNote.textContent && h("p", { class: "muted" }, toolbarNote.textContent),
          [...productAdmin.querySelectorAll("a")].map(link),
          [...toolbar.querySelectorAll(".push button")].map(control =>
            button(/** @type {HTMLButtonElement} */ (control), close),
          ),
        ),
      ]);
    }

    function deleteConfirmation() {
      const confirm = guarded(
        h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete for good"),
        () =>
          run(async () => {
            await deleteItem(id);
            hooks.onGone();
          }),
      );
      const keep = h("button", { type: "button", class: "cs-button", "data-keep": "" }, "Keep it");
      keep.addEventListener("click", () => {
        confirmingDelete = false;
        drawToolbar();
      });
      return h(
        "span",
        { class: "push confirm", role: "group", "aria-label": "Confirm delete" },
        h("span", null, "Delete this and its quotes for good?"),
        confirm,
        keep,
      );
    }

    function drawHeader() {
      if (!item) return;
      const current = item;
      const heading = h("h2", { class: "cs-title", tabindex: "-1" }, itemHeading(current));
      replace(header, heading);
      return heading;
    }

    function drawBanner() {
      if (!item) return;
      const current = item;
      replace(
        banner,
        current.replyOwedAt &&
          h(
            "div",
            { class: "banner" },
            h("span", { class: "cs-dot cs-dot-attention", "aria-hidden": "true" }),
            h("span", { class: "grow" }, "Reply owed: this person is waiting to hear back."),
            guarded(h("button", { type: "button", class: "cs-button cs-small" }, "Dismiss"), () =>
              run(async () => adopt(await patchItem(id, { replyOwed: false }))),
            ),
          ),
      );
    }

    let drawnThread = "";

    function drawThread() {
      if (!item) return;
      const current = item;
      const key = current.messages.map(message => message.id).join(" ");
      if (key === drawnThread) return;
      drawnThread = key;
      replace(
        thread,
        current.messages.map(message =>
          h(
            "li",
            { class: `message ${message.direction}`, "data-direction": message.direction },
            h(
              "p",
              { class: "message-head" },
              h("strong", null, message.direction === "out" ? "You" : senderName(current)),
              h("time", { datetime: message.createdAt }, formatTime(message.createdAt)),
            ),
            h("p", { class: "message-body" }, message.bodyText),
            message.hasHtml && formattedView(message.id),
          ),
        ),
      );
    }

    /**
     * Inbound HTML loads only on request, as its own sandboxed document from the API.
     * @param {string} messageId
     */
    function formattedView(messageId) {
      const toggle = h("button", { type: "button", class: "cs-button cs-small" });
      const wrapper = h("div", { class: "formatted" }, toggle);
      const frame = () =>
        h(
          "figure",
          null,
          h("iframe", {
            sandbox: true,
            referrerpolicy: "no-referrer",
            title: "Formatted view of this message",
            src: `/api/items/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/html`,
          }),
          h("figcaption", { class: "muted" }, "Formatted view"),
        );
      const show = (/** @type {boolean} */ open) => {
        toggle.setAttribute("aria-expanded", String(open));
        toggle.textContent = open ? "Hide formatted" : "Show formatted";
        if (open) wrapper.append(frame());
        else wrapper.querySelector("figure")?.remove();
      };
      toggle.addEventListener("click", () => {
        const open = !formattedOpen.has(messageId);
        if (open) formattedOpen.add(messageId);
        else formattedOpen.delete(messageId);
        show(open);
      });
      show(formattedOpen.has(messageId));
      return wrapper;
    }

    function drawAttachments() {
      if (!item) return;
      const current = item;
      replace(
        attachments,
        current.attachments.length > 0 &&
          panel(
            "attachments-title",
            "Attachments",
            h(
              "ul",
              { class: "panel-list" },
              current.attachments.map(attachment =>
                h(
                  "li",
                  null,
                  h(
                    "a",
                    {
                      href: `/api/items/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachment.id)}`,
                      download: "",
                    },
                    attachment.filename ?? "Attachment",
                  ),
                  h("span", { class: "muted" }, ` (${formatSize(attachment.size)})`),
                ),
              ),
            ),
            { scroll: false },
          ),
      );
    }

    function drawQuotes() {
      if (!item) return;
      const current = item;
      replace(
        quotes,
        current.testimonials.length > 0 &&
          panel(
            "quotes-title",
            "Quotes",
            h(
              "ul",
              { class: "panel-list" },
              current.testimonials.map(testimonial => {
                const withdrawn = testimonial.withdrawnAt !== null;
                const approved = testimonial.approvedAt !== null && !withdrawn;
                const status = approved ? "Approved" : withdrawn ? "Withdrawn" : "Waiting for approval";
                const action = approved
                  ? guarded(h("button", { type: "button", class: "cs-button" }, "Withdraw"), () =>
                      run(async () => {
                        await withdrawTestimonial(testimonial.id);
                        await refresh();
                      }),
                    )
                  : guarded(
                      h(
                        "button",
                        { type: "button", class: "cs-button cs-primary" },
                        withdrawn ? "Approve again" : "Approve",
                      ),
                      () =>
                        run(async () => {
                          await approveTestimonial(testimonial.id);
                          await refresh();
                        }),
                    );
                return h(
                  "li",
                  { class: "quote", "data-status": approved ? "approved" : withdrawn ? "withdrawn" : "waiting" },
                  h("blockquote", null, testimonial.excerpt),
                  h(
                    "p",
                    { class: "muted" },
                    `${testimonial.attribution} · `,
                    h("strong", { class: "quote-status" }, status),
                  ),
                  action,
                );
              }),
            ),
            { scroll: false },
          ),
      );
    }

    function drawProductAdmin() {
      if (!item) return;
      const { adminLinks, context, productName } = item;
      replace(
        productAdmin,
        adminLinks.map(({ field, url, label }) =>
          h(
            "a",
            { class: "cs-button", href: url, target: "_blank", rel: "noopener noreferrer" },
            label ? `Open this ${label} in ${productName} admin` : `Open in ${productName} admin`,
            h("span", { class: "visually-hidden" }, ` for ${String(context?.[field] ?? "")}`),
          ),
        ),
      );
    }

    function drawDetails() {
      if (!item) return;
      const current = item;
      /** @type {[string, string | null][]} */
      const rows = [
        ["Received", formatTime(current.createdAt)],
        ["Source", sourceLabel(current.source)],
        ["Page or section", current.sourcePage || current.section || null],
        ["App version", current.appVersion],
        ["Contact", [current.contactName, current.contactEmail].filter(Boolean).join(" · ") || null],
        ["Authentication", current.authResult ? authSentence(current.authResult) : null],
        [
          "Quoting",
          current.kind === "feedback"
            ? current.quoteConsent
              ? "They agreed to be quoted"
              : "They didn't agree to be quoted"
            : null,
        ],
      ];
      const shown = rows.filter(([, value]) => value);
      const isOpen = details.querySelector("details")?.open ?? false;
      const origin =
        current.source === "email"
          ? kindLabel(current.kind)
          : `${kindLabel(current.kind)} from the ${sourceLabel(current.source).toLowerCase()}`;
      const summary = [origin, current.appVersion && `version ${current.appVersion}`].filter(Boolean).join(", ");
      replace(
        details,
        h(
          "details",
          { class: "message-details", open: isOpen },
          h("summary", null, icon(...OPEN_ICON), summary, h("span", { class: "visually-hidden" }, ", details")),
          h(
            "dl",
            { class: "cs-kv" },
            shown.flatMap(([name, value]) => fact(name, value)),
          ),
        ),
      );
    }

    function draw() {
      const heading = drawHeader();
      replyPanel.show(/** @type {ItemDetail} */ (item));
      drawToolbar();
      drawBanner();
      drawThread();
      drawAttachments();
      drawQuotes();
      drawProductAdmin();
      drawDetails();
      return heading;
    }

    draw()?.focus();
    if (hooks.openReply) replyPanel.focus();
  }

  /**
   * The reply box at the bottom: one line until it's used, then it grows and says who it goes to and from which address.
   * @param {() => Promise<void>} refresh
   */
  function replyComposer(refresh) {
    const error = h("div", { class: "status" });
    const text = h("textarea", {
      id: "reply-text",
      name: "text",
      class: "cs-input",
      rows: "1",
      maxlength: String(REPLY_MAX),
    });
    const send = guarded(h("button", { type: "button", class: "cs-button cs-primary" }, "Send reply"), async () => {
      replace(error);
      if (!text.value.trim()) {
        replace(error, failure("Write something to send first."));
        return;
      }
      try {
        await sendReply(id, text.value);
        text.value = "";
        await refresh();
      } catch (caught) {
        replace(error, failure(/** @type {Error} */ (caught).message));
      }
    });
    const addresses = h("p", { class: "muted reply-addresses" });
    const form = h(
      "section",
      { class: "composer dock reply", "aria-label": "Reply" },
      addresses,
      error,
      h("label", { class: "visually-hidden", for: "reply-text" }, "Your reply"),
      text,
      send,
    );
    const root = h("div");
    return {
      root,
      focus: () => text.focus(),
      /** @param {ItemDetail} current */
      show({ contactName, contactEmail, replyFrom }) {
        if (!contactEmail) {
          replace(root, h("p", { class: "no-reply muted" }, NO_CONTACT));
          return;
        }
        text.placeholder = `Reply to ${contactName?.trim() || contactEmail}`;
        addresses.textContent = `To ${contactEmail}${replyFrom ? `, from ${replyFrom}` : ""}. Plain text.`;
        if (!form.isConnected) replace(root, form);
      },
    };
  }

  /**
   * @param {() => Promise<void>} refresh
   * @param {() => void} close
   */
  function issueDraftPanel(refresh, close) {
    const error = h("div", { class: "status" });
    const repo = h("input", { id: "draft-repo", name: "repo", class: "cs-input", type: "text", autocomplete: "off" });
    const title = h("input", {
      id: "draft-title",
      name: "title",
      class: "cs-input",
      type: "text",
      maxlength: "256",
      autocomplete: "off",
    });
    const body = h("textarea", { id: "draft-body", name: "body", class: "cs-input", rows: "12" });
    const labels = h("input", {
      id: "draft-labels",
      name: "labels",
      class: "cs-input",
      type: "text",
      autocomplete: "off",
    });
    const create = guarded(h("button", { type: "button", class: "cs-button cs-primary" }, "Create issue"), async () => {
      replace(error);
      try {
        await createIssue(id, {
          repo: repo.value.trim(),
          title: title.value,
          body: body.value,
          labels: labels.value
            .split(",")
            .map(label => label.trim())
            .filter(Boolean),
        });
        close();
        await refresh();
      } catch (caught) {
        replace(error, failure(/** @type {Error} */ (caught).message));
      }
    });
    const form = h(
      "div",
      { class: "form" },
      h(
        "p",
        { class: "muted" },
        "Issues are public. Edit this and remove anything that could identify the person before you create it.",
      ),
      labelled("draft-repo", "Repository", repo),
      labelled("draft-title", "Title", title),
      labelled("draft-body", "Description", body),
      labelled("draft-labels", "Labels, separated by commas", labels),
      error,
      h("div", { class: "buttons" }, create, button("Cancel", close)),
    );
    const root = h(
      "section",
      { class: "composer", hidden: true, "aria-label": "GitHub issue draft" },
      loading("Loading the draft…"),
    );
    let loaded = false;
    return {
      root,
      /** @param {string} itemId */
      async open(itemId) {
        if (loaded) return;
        replace(root, loading("Loading the draft…"));
        try {
          const draft = await getIssueDraft(itemId);
          repo.value = draft.repo;
          title.value = draft.title;
          body.value = draft.body;
          labels.value = draft.labels.join(", ");
          replace(root, form);
          loaded = true;
        } catch (caught) {
          replace(root, failure(/** @type {Error} */ (caught).message));
        }
      },
    };
  }

  /**
   * @param {() => Promise<void>} refresh
   * @param {() => void} close
   */
  function quoteComposer(refresh, close) {
    const error = h("div", { class: "status" });
    const preview = h("blockquote", { class: "preview" });
    const hint = h("p", { class: "muted" }, "Select the words to quote in the message, then save them.");
    const save = guarded(
      h("button", { type: "button", class: "cs-button cs-primary", disabled: true }, "Save quote"),
      async () => {
        replace(error);
        try {
          await createExcerpt(id, selectedText);
          selectedText = "";
          window.getSelection()?.removeAllRanges();
          close();
          await refresh();
        } catch (caught) {
          replace(error, failure(/** @type {Error} */ (caught).message));
        }
      },
    );
    const root = h(
      "section",
      { class: "composer", hidden: true, "aria-label": "Quote" },
      hint,
      preview,
      error,
      h("div", { class: "buttons" }, save, button("Cancel", close)),
    );
    return {
      root,
      /** @param {string} text */
      show(text) {
        preview.textContent = text;
        preview.hidden = !text;
        save.disabled = !text;
      },
    };
  }

  return {
    destroy() {
      alive = false;
      stopListening?.();
    },
  };
}
