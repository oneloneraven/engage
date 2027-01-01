import { changeNotificationSetting, getNotifications, removeDevice, testDevice } from "../api.js";
import { emptyRow, panel, stackedTable } from "../components.js";
import { failure, guarded, h, loading, replace } from "../dom.js";
import { formatDay, formatTime } from "../format.js";
import { updatedStamp } from "../live.js";
import { isApp, thisPhone, turnOffPhone, turnOnPhone } from "../this-phone.js";
import { canNotify, isBlocked, thisDevice, turnOff, turnOn } from "../push.js";

/** @typedef {import("../api.js").Notifications} Notifications */

const KINDS = /** @type {const} */ ([
  ["releases", "Releases waiting", "A release needs approving, or Google rejects an Alpha."],
  ["health", "Something going down", "A product stops working, and when it's healthy again."],
  ["messages", "New messages", "Feedback, an issue report, an email or a reply."],
  ["testers", "Testers", "Someone to add or take off the list, or a new version's email that didn't reach everyone."],
]);

const BLOCKED =
  "Firefox is blocking Engage's notifications. Allow them from the icon beside the address, then try again.";

const PHONE_BLOCKED = "Android is blocking Engage's notifications. Allow them in the phone's settings, then try again.";

/** @param {string} label @param {() => Promise<void>} action @param {string} className @param {string} [about] */
const button = (label, action, className, about) =>
  guarded(
    h(
      "button",
      { type: "button", class: `cs-button ${className}` },
      label,
      about && h("span", { class: "visually-hidden" }, ` ${about}`),
    ),
    action,
  );

/**
 * What Engage notifies about, and where.
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function settingsPage(container) {
  document.title = "Settings – Engage";
  updatedStamp().hidden = true;
  const status = h("div", { class: "status" });
  const body = h("div", { class: "signal-page notifications" }, loading());
  container.append(h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, "Settings")), status, body);
  let alive = true;

  /** @param {string} text */
  function say(text) {
    const note = h("p", { role: "status", tabindex: "-1" }, text);
    replace(status, note);
    note.focus();
  }

  /** @param {unknown} error */
  const fail = error => {
    if (alive) replace(status, failure(error instanceof Error ? error.message : "Something went wrong."));
  };

  /** @param {() => Promise<string>} action resolves to what to say once it's done */
  const reporting = action => async () => {
    try {
      const text = await action();
      await load();
      if (alive) say(text);
    } catch (error) {
      fail(error);
    }
  };

  const text = (/** @type {string} */ words) => h("p", null, words);

  /** @param {import("../this-phone.js").Phone} phone */
  function phonePanel({ id, isBlocked, isLimited }) {
    const on = (/** @type {string} */ label) =>
      button(
        label,
        reporting(async () => {
          const phone = await turnOnPhone(id !== null);
          if (phone.isBlocked) throw new Error(PHONE_BLOCKED);
          return phone.isLimited
            ? "This phone now gets notifications, but only while it's awake."
            : "This phone now gets notifications.";
        }),
        "cs-primary",
      );
    const off = button(
      "Turn off",
      reporting(async () => {
        await turnOffPhone();
        return "This phone no longer gets notifications.";
      }),
      "",
    );
    if (!id)
      return [
        text(
          "This phone isn't getting notifications. Engage keeps its own connection open for them, so Android asks you to allow notifications, and to let Engage run in the background.",
        ),
        on("Turn on"),
      ];
    if (isBlocked) return [text(PHONE_BLOCKED), h("div", { class: "row-actions" }, on("Try again"), off)];
    if (isLimited)
      return [
        text(
          "This phone stops getting notifications when it sleeps, because Android closes Engage's connection. Let Engage run in the background to keep them coming.",
        ),
        h("div", { class: "row-actions" }, on("Let it run"), off),
      ];
    return [text("This phone gets notifications, even while Engage is closed and the phone is asleep."), off];
  }

  /** @param {string | null} here this browser's id @param {string | null} pushKey */
  function browserPanel(here, pushKey) {
    if (!canNotify())
      return text("This browser can't get Engage's notifications. Open this page in Firefox to turn them on.");
    if (!pushKey) return text("Notifications aren't set up on this server yet.");
    if (here)
      return [
        text(
          "This browser gets notifications while Firefox is running. Any sent while it's closed wait for up to a day.",
        ),
        button(
          "Turn off",
          reporting(async () => {
            await turnOff(here);
            return "Notifications are off in this browser.";
          }),
          "",
        ),
      ];
    return [
      text("This browser isn't getting notifications."),
      button(
        "Turn on",
        reporting(async () => {
          if (isBlocked() || !(await turnOn(pushKey))) throw new Error(BLOCKED);
          return "Notifications are on in this browser.";
        }),
        "cs-primary",
      ),
    ];
  }

  /** @param {Notifications["settings"]} settings */
  const settingsList = settings =>
    KINDS.map(([kind, name, description]) => {
      const box = h("input", { type: "checkbox", id: `kind-${kind}`, "aria-describedby": `about-${kind}` });
      box.checked = settings[kind];
      box.addEventListener("change", async () => {
        box.disabled = true;
        try {
          await changeNotificationSetting(kind, box.checked);
          replace(status);
        } catch (error) {
          box.checked = !box.checked;
          fail(error);
        }
        box.disabled = false;
        box.focus();
      });
      return h(
        "div",
        { class: "setting" },
        box,
        h("label", { for: `kind-${kind}` }, name),
        h("p", { class: "muted", id: `about-${kind}` }, description),
      );
    });

  /** @param {Notifications["devices"]} devices @param {string | null} here */
  const devicesTable = (devices, here) =>
    stackedTable(
      [{ text: "Device" }, { text: "Added" }, { text: "Last reached" }, { text: "Actions", class: "cs-actions" }],
      devices.length === 0
        ? emptyRow(4, "No devices get notifications yet.")
        : devices.map(({ id, name, addedAt, reachedAt }) =>
            h(
              "tr",
              { "data-id": id },
              h(
                "td",
                null,
                name,
                id === here && h("span", { class: "muted" }, isApp ? " (this phone)" : " (this browser)"),
              ),
              h("td", null, formatDay(addedAt)),
              h("td", null, reachedAt ? formatTime(reachedAt) : "Not yet"),
              h(
                "td",
                { class: "cs-actions" },
                h(
                  "span",
                  { class: "row-actions" },
                  button(
                    "Test",
                    reporting(async () => {
                      await testDevice(id);
                      return `Sent a test to ${name}.`;
                    }),
                    "cs-small",
                    name,
                  ),
                  button(
                    "Remove",
                    reporting(async () => {
                      await (id !== here ? removeDevice(id) : isApp ? turnOffPhone() : turnOff(id));
                      return `Removed ${name}. It won't get any more notifications.`;
                    }),
                    "cs-small cs-destructive",
                    name,
                  ),
                ),
              ),
            ),
          ),
      "devices",
    );

  async function load() {
    const { settings, devices, pushKey } = await getNotifications();
    const phone = await thisPhone(devices);
    const here = phone ? phone.id : await thisDevice(devices);
    if (!alive) return;
    replace(
      body,
      phone
        ? panel("phone-title", "This phone", h("div", { class: "panel-body" }, phonePanel(phone)))
        : panel("browser-title", "This browser", h("div", { class: "panel-body" }, browserPanel(here, pushKey))),
      panel("kinds-title", "What to send", h("div", { class: "panel-body settings" }, settingsList(settings)), {
        meta: "To every device",
      }),
      panel("devices-title", "Devices", devicesTable(devices, here)),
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
