import { deleteTesters, getTesters, sendTestEmails, testersAdded, testersTakenOff } from "../../api.js";
import { emptyRow, panel, stackedTable } from "../../components.js";
import { failure, guarded, h, loading, replace } from "../../dom.js";
import { formatDay } from "../../format.js";

/** @typedef {import("../../api.js").Tester} Tester */

/** @param {number} count @param {string} noun */
const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** @param {number} count */
const unconfirmedText = count => {
  if (count === 0) return "No sign-ups are waiting to be confirmed.";
  return `${plural(count, "sign-up")} ${count === 1 ? "hasn't" : "haven't"} been confirmed yet. Each is deleted after 7 days.`;
};

/** @param {{ invited: number, failed: number }} result */
const invitedText = ({ invited, failed }) => {
  const sent = `Invited ${plural(invited, "tester")}.`;
  return failed ? `${sent} ${plural(failed, "email")} couldn't be sent: press Added to try again.` : sent;
};

/** @param {...(string | null)} cells */
const row = (...cells) =>
  h(
    "tr",
    null,
    cells.map(cell => h("td", null, cell)),
  );

/** @param {string} label @param {() => Promise<void>} action @param {string} [className] */
const button = (label, action, className = "") =>
  guarded(h("button", { type: "button", class: `cs-button${className ? ` ${className}` : ""}` }, label), action);

/**
 * Deaftly's testers: who to add to Google Play's list, who to take off it, and who is testing.
 * @type {import("../pages.js").PageMount}
 */
export function testersPage(container, { product }) {
  const body = h("div", { class: "signal-page" }, loading());
  const status = h("div", { class: "status" });
  container.append(status, body);
  let alive = true;

  /** @param {string} text */
  function say(text) {
    const note = h("p", { role: "status", tabindex: "-1" }, text);
    replace(status, note);
    note.focus();
  }

  /** @param {() => Promise<string>} action resolves to what to say once it's done */
  const reporting = action => async () => {
    try {
      const text = await action();
      if (alive) say(text);
    } catch (error) {
      if (alive) replace(status, failure(/** @type {Error} */ (error).message));
    }
  };

  async function load() {
    const lists = await getTesters(product.route);
    if (alive) draw(lists);
  }

  /** @param {{ googleEmail: string }[]} people */
  const copyButton = people =>
    button(
      "Copy addresses",
      reporting(async () => {
        await navigator.clipboard.writeText(people.map(person => person.googleEmail).join(", ")).catch(() => {
          throw new Error("Couldn't copy: select the addresses in the table instead.");
        });
        return `Copied ${people.length === 1 ? "1 address" : `${people.length} addresses`}.`;
      }),
    );

  /** @param {Tester[]} people */
  const toAddPanel = people =>
    panel(
      "to-add-title",
      "To add",
      [
        stackedTable(
          [{ text: "Google account" }, { text: "Confirmed" }],
          people.map(tester => row(tester.googleEmail, formatDay(tester.confirmedAt))),
          "testers",
        ),
        h(
          "div",
          { class: "panel-actions" },
          h("p", { class: "muted" }, "Add them to the email list in Play Console, then press Added to invite them."),
          h(
            "div",
            { class: "buttons" },
            copyButton(people),
            button(
              "Added",
              reporting(async () => {
                const result = await testersAdded(
                  product.route,
                  people.map(tester => tester.id),
                );
                await load();
                return invitedText(result);
              }),
              "cs-primary",
            ),
          ),
        ),
      ],
      { meta: String(people.length) },
    );

  /** @param {{ id: string, googleEmail: string }[]} people */
  const toTakeOffPanel = people =>
    panel(
      "to-take-off-title",
      "To take off",
      [
        stackedTable(
          [{ text: "Google account" }],
          people.map(person => row(person.googleEmail)),
          "testers",
        ),
        h(
          "div",
          { class: "panel-actions" },
          h(
            "p",
            { class: "muted" },
            "They've left. Take them off the email list in Play Console, then press Taken off.",
          ),
          h(
            "div",
            { class: "buttons" },
            copyButton(people),
            button(
              "Taken off",
              reporting(async () => {
                await testersTakenOff(
                  product.route,
                  people.map(person => person.id),
                );
                await load();
                return "Done. Their addresses are deleted.";
              }),
              "cs-primary",
            ),
          ),
        ),
      ],
      { meta: String(people.length) },
    );

  /** @param {import("../../../testers/store.js").TesterLists} lists */
  function draw({ toAdd, toTakeOff, testers, unconfirmed }) {
    const actions = h("div", { class: "buttons" });
    const testEmail = button(
      "Send me the emails",
      reporting(async () => {
        await sendTestEmails(product.route);
        return "Sent all three. Their confirm and leave links don't do anything.";
      }),
    );
    const remove = h("button", { type: "button", class: "cs-button cs-destructive" }, "Delete every tester");
    remove.disabled = toAdd.length + toTakeOff.length + testers.length + unconfirmed === 0;
    remove.addEventListener("click", () => {
      const keep = h("button", { type: "button", class: "cs-button" }, "Keep them");
      keep.addEventListener("click", () => {
        showActions();
        remove.focus();
      });
      const confirm = button(
        "Delete for good",
        reporting(async () => {
          await deleteTesters(product.route);
          await load();
          return "Every tester and sign-up is deleted.";
        }),
        "cs-destructive",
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
      toAdd.length ? toAddPanel(toAdd) : null,
      toTakeOff.length ? toTakeOffPanel(toTakeOff) : null,
      panel(
        "testers-title",
        "Testers",
        stackedTable(
          [{ text: "Google account" }, { text: "Our emails go to" }, { text: "Added" }],
          testers.length === 0
            ? emptyRow(3, "Nobody has been added yet.")
            : testers.map(tester =>
                row(tester.googleEmail, tester.contactEmail ?? tester.googleEmail, formatDay(String(tester.addedAt))),
              ),
          "testers",
        ),
        { meta: testers.length ? String(testers.length) : null },
      ),
      h("p", { class: "muted" }, unconfirmedText(unconfirmed)),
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
