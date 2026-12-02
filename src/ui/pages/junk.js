import { deleteItem, listItems, patchItem } from "../api.js";
import { panel } from "../components.js";
import { emptyState, failure, guarded, h, loading, prefersReducedMotion, replace } from "../dom.js";
import { formatDay, itemTitle, kindLabel } from "../format.js";

/**
 * One product's junk, a view of its inbox.
 * @param {HTMLElement} container
 * @param {{ product: { slug: string, name: string }, base: string }} options
 * @returns {import("../router.js").Page}
 */
export function junkPage(container, { product, base }) {
  document.title = `Junk – ${product.name} – Engage`;
  const status = h("div", { class: "status" });
  const list = h("ul", { class: "rows" });
  const body = h("div", null, loading());
  const more = h("button", { type: "button", class: "cs-button more", hidden: true }, "Show more");
  container.append(
    h(
      "div",
      { class: "junk" },
      h("p", { class: "back-to" }, h("a", { href: base, "data-link": "" }, "Back to the inbox")),
      h("p", { class: "muted" }, "Spam and anything you've marked as junk. Engage deletes it after 30 days."),
      status,
      panel("junk-title", "Junk", [body, more], { scroll: false }),
    ),
  );
  let alive = true;
  /** @type {string | null} */
  let cursor = null;

  /** @param {HTMLElement} li */
  function leave(li) {
    li.classList.add("leaving");
    setTimeout(
      () => {
        li.remove();
        if (list.children.length === 0) showEmpty();
      },
      prefersReducedMotion() ? 0 : 150,
    );
  }

  /** @param {import("../api.js").ItemSummary} item */
  function row(item) {
    const li = h("li", { class: "junk-row", "data-id": item.id });
    const actions = h("span", { class: "row-actions" });

    /** @param {() => Promise<unknown>} work */
    async function run(work) {
      status.replaceChildren();
      try {
        await work();
      } catch (error) {
        status.replaceChildren(failure(/** @type {Error} */ (error).message));
        return false;
      }
      return true;
    }

    function drawActions() {
      const restore = guarded(h("button", { type: "button", class: "cs-button" }, "Not junk"), async () => {
        if (await run(() => patchItem(item.id, { junk: false }))) leave(li);
      });
      const remove = h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete for good");
      remove.addEventListener("click", drawConfirmation);
      replace(actions, restore, remove);
    }

    function drawConfirmation() {
      const confirm = guarded(
        h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete for good"),
        async () => {
          if (await run(() => deleteItem(item.id))) leave(li);
        },
      );
      const keep = h("button", { type: "button", class: "cs-button" }, "Keep it");
      keep.addEventListener("click", () => {
        drawActions();
        /** @type {HTMLElement | null} */ (actions.querySelector("button:last-child"))?.focus();
      });
      replace(
        actions,
        h(
          "span",
          { class: "confirm", role: "group", "aria-label": "Confirm delete" },
          h("span", null, "Delete this for good?"),
          confirm,
          keep,
        ),
      );
      keep.focus();
    }

    drawActions();
    li.append(
      h(
        "a",
        { class: "row-link", href: `${base}/${encodeURIComponent(item.id)}`, "data-link": "" },
        h(
          "span",
          { class: "row-body" },
          h("span", { class: "row-title" }, itemTitle(item)),
          item.preview && h("span", { class: "row-preview" }, item.preview),
          h("span", { class: "row-meta" }, `${kindLabel(item.kind)}, ${formatDay(item.createdAt)}`),
        ),
      ),
      actions,
    );
    return li;
  }

  function showEmpty() {
    replace(
      body,
      h("div", { class: "panel-body" }, emptyState("No junk. Anything Engage filters out as spam lands here.")),
    );
  }

  async function load() {
    try {
      const page = await listItems({ state: "junk", product: product.slug, ...(cursor && { cursor }) });
      if (!alive) return;
      cursor = page.next;
      list.append(...page.items.map(row));
      if (list.children.length === 0) showEmpty();
      else replace(body, list);
      more.hidden = cursor === null;
    } catch (error) {
      if (alive) replace(body, failure(/** @type {Error} */ (error).message));
    }
  }

  guarded(more, load);
  load();

  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}
