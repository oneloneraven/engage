import { deleteTesters, getTesters, sendTestEmails } from "../../api.js";
import { emptyRow, panel, table } from "../../components.js";
import { failure, guarded, h, loading, replace } from "../../dom.js";
import { formatDay } from "../../format.js";

/** @param {number} count */
const unconfirmedText = count => {
  if (count === 0) return "No sign-ups are waiting to be confirmed.";
  const who = count === 1 ? "1 sign-up hasn't" : `${count} sign-ups haven't`;
  return `${who} been confirmed yet. Each is deleted after 7 days.`;
};

/** @param {import("../../api.js").Tester} tester */
const row = tester =>
  h(
    "tr",
    null,
    h("td", null, tester.googleEmail),
    h("td", null, tester.contactEmail ?? tester.googleEmail),
    h("td", null, formatDay(tester.confirmedAt)),
  );

/**
 * Everyone who has signed up to test Deaftly and confirmed it.
 * @type {import("../pages.js").PageMount}
 */
export function testersPage(container, { product }) {
  const body = h("div", { class: "signal-page" }, loading());
  container.append(body);
  let alive = true;

  async function load() {
    const { testers, unconfirmed } = await getTesters(product.route);
    if (!alive) return;
    draw(testers, unconfirmed);
  }

  /**
   * @param {import("../../api.js").Tester[]} testers
   * @param {number} unconfirmed
   */
  function draw(testers, unconfirmed) {
    const status = h("div", { class: "status" });
    const actions = h("div", { class: "buttons" });

    const testEmail = guarded(h("button", { type: "button", class: "cs-button" }, "Send me a test email"), async () => {
      try {
        await sendTestEmails(product.route);
        replace(status, h("p", { role: "status" }, "Sent. Its links don't do anything."));
      } catch (error) {
        replace(status, failure(/** @type {Error} */ (error).message));
      }
    });
    const remove = h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete every tester");
    remove.disabled = testers.length + unconfirmed === 0;
    remove.addEventListener("click", () => {
      const keep = h("button", { type: "button", class: "cs-button" }, "Keep them");
      keep.addEventListener("click", () => {
        showActions();
        remove.focus();
      });
      const confirm = guarded(
        h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete for good"),
        async () => {
          try {
            await deleteTesters(product.route);
            await load();
          } catch (error) {
            if (alive) replace(status, failure(/** @type {Error} */ (error).message));
          }
        },
      );
      replace(
        actions,
        h(
          "span",
          { class: "confirm", role: "group", "aria-label": "Confirm delete" },
          h("span", null, "Delete every tester and sign-up for good?"),
          confirm,
          keep,
        ),
      );
      keep.focus();
    });
    const showActions = () => replace(actions, testEmail, remove);
    showActions();

    replace(
      body,
      panel(
        "testers-title",
        "Testers",
        table(
          [{ text: "Google account" }, { text: "Our emails go to" }, { text: "Confirmed" }],
          testers.length === 0 ? emptyRow(3, "Nobody has signed up and confirmed yet.") : testers.map(row),
          "testers",
        ),
        { meta: testers.length ? String(testers.length) : null },
      ),
      h("p", { class: "muted" }, unconfirmedText(unconfirmed)),
      status,
      actions,
    );
  }

  load().catch(error => {
    if (alive) replace(body, failure(error.message));
  });
  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}
