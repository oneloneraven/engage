import { $, $$, browser, expect } from "@wdio/globals";
import { api } from "./fixtures.js";

const isFirefox = () => String(browser.capabilities.browserName).toLowerCase() === "firefox";
const ON = { releases: true, health: true, messages: true, testers: true };
const LAPTOP = {
  id: "laptop",
  type: "browser",
  name: "Firefox on Linux",
  addedAt: "2026-12-20T10:00:00.000Z",
  reachedAt: "2026-12-30T09:00:00.000Z",
};
const PUSH_KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";

const panel = id => $(`section[aria-labelledby="${id}-title"]`);
const device = id => $(`tr[data-id="${id}"]`);

async function mockPage(devices = []) {
  const mock = await browser.mock(api("/api/notifications"));
  await mock.respond({ settings: ON, devices, pushKey: PUSH_KEY });
}

/** Stands in for Firefox's permission prompt and Mozilla's push service, which tests never reach. */
const standInForPush = permission =>
  browser.execute(answer => {
    let subscribed = false;
    const made = {
      toJSON: () => ({ endpoint: "https://updates.push.services.mozilla.com/x", keys: { p256dh: "p", auth: "a" } }),
      unsubscribe: async () => {
        subscribed = false;
        return true;
      },
    };
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => answer });
    Notification.requestPermission = async () => answer;
    PushManager.prototype.getSubscription = async () => (subscribed ? made : null);
    PushManager.prototype.subscribe = async () => {
      subscribed = true;
      return made;
    };
  }, permission);

afterEach(async () => {
  await browser.mockRestoreAll();
  await browser.execute(() => localStorage.clear());
});

/** Both browsers share one database, so each turns off a kind of its own. */
const ownKind = () => (isFirefox() ? "testers" : "messages");

describe("settings", () => {
  it("opens from the navigation, and from the old Notifications address", async () => {
    await browser.url("/");
    await $("nav[aria-label=Main] a[href='/settings']").click();
    await expect($("h1")).toHaveText("Settings");
    await expect($("nav[aria-label=Main] a[href='/settings']")).toHaveAttribute("aria-current", "page");
    await browser.url("/notifications");
    await expect($("h1")).toHaveText("Settings");
    expect(new URL(await browser.getUrl()).pathname).toBe("/settings");
    await expect(panel("devices")).toHaveText(expect.stringContaining("No devices get notifications yet."));
    await $(".cs-brand").click();
    await expect($("h1")).toHaveText("Home");
  });

  it("keeps a kind turned off", async () => {
    const kind = ownKind();
    await browser.url("/settings");
    const box = $(`#kind-${kind}`);
    await box.waitForExist();
    await expect(box).toBeSelected();
    await $(`label[for=kind-${kind}]`).click();
    try {
      await browser.waitUntil(() =>
        browser.execute(async id => !(await (await fetch("/api/notifications")).json()).settings[id], kind),
      );
      await browser.url("/settings");
      await $(`#kind-${kind}`).waitForExist();
      await expect($(`#kind-${kind}`)).not.toBeSelected();
      await expect($("#kind-releases")).toBeSelected();
    } finally {
      await browser.execute(
        id =>
          fetch(`/api/notifications/settings/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: '{"on":true}',
          }),
        kind,
      );
    }
  });

  it("puts a kind back when it couldn't be changed", async () => {
    const mock = await browser.mock(api("/api/notifications/settings/health"), { method: "put" });
    await mock.respond({ error: "internal" }, { statusCode: 500, fetchResponse: false });
    await browser.url("/settings");
    await $("#kind-health").click();
    await expect($("main [role=alert]")).toBeDisplayed();
    await expect($("#kind-health")).toBeSelected();
  });

  it("tests and removes a device", async () => {
    await mockPage([LAPTOP]);
    const tests = await browser.mock(api("/api/notifications/devices/laptop/test"), { method: "post" });
    await tests.respond({ ok: true }, { fetchResponse: false });
    const removals = await browser.mock(api("/api/notifications/devices/laptop"), { method: "delete" });
    await removals.respond({ ok: true }, { fetchResponse: false });
    await browser.url("/settings");
    await device("laptop").$("button*=Test").click();
    await expect($("main [role=status]")).toHaveText("Sent a test to Firefox on Linux.");
    await device("laptop").$("button*=Remove").click();
    await expect($("main [role=status]")).toHaveText("Removed Firefox on Linux. It won't get any more notifications.");
    expect(removals.calls).toHaveLength(1);
  });

  it("says when a test couldn't be sent", async () => {
    await mockPage([LAPTOP]);
    const mock = await browser.mock(api("/api/notifications/devices/laptop/test"), { method: "post" });
    await mock.respond({ error: "device-unreachable" }, { statusCode: 502, fetchResponse: false });
    await browser.url("/settings");
    await device("laptop").$("button*=Test").click();
    await expect($("main [role=alert]")).toHaveText("Couldn't send the test: try again in a minute.");
  });

  it("turns on in Firefox and off again, and offers nothing in another browser", async () => {
    await mockPage();
    await browser.url("/settings");
    await panel("browser").waitForExist();
    if (!isFirefox()) {
      await expect(panel("browser")).toHaveText(expect.stringContaining("Open this page in Firefox"));
      await expect(panel("browser").$("button")).not.toBeExisting();
      return;
    }
    await standInForPush("granted");
    const added = await browser.mock(api("/api/notifications/devices"), { method: "post" });
    await added.respond({ id: "laptop" }, { statusCode: 201, fetchResponse: false });
    await mockPage([LAPTOP]);
    await panel("browser").$("button=Turn on").click();
    await expect($("main [role=status]")).toHaveText("Notifications are on in this browser.");
    await expect(device("laptop")).toHaveText(expect.stringContaining("(this browser)"));

    const removed = await browser.mock(api("/api/notifications/devices/laptop"), { method: "delete" });
    await removed.respond({ ok: true }, { fetchResponse: false });
    await panel("browser").$("button=Turn off").click();
    await expect($("main [role=status]")).toHaveText("Notifications are off in this browser.");
    await expect(panel("browser").$("button=Turn on")).toBeDisplayed();
  });

  describe("in the Android app", () => {
    let script;
    /** Stands in for the app, which answers the page about its phone. */
    const inApp = async phone => {
      script = await browser.addInitScript(state => {
        const answer = changes => async () => Object.assign(state, changes);
        window.engagePhone = {
          read: answer({}),
          turnOn: answer({ id: "phone", isLimited: false }),
          turnOff: answer({ id: null }),
        };
      }, phone);
    };
    const PHONE = { ...LAPTOP, id: "phone", type: "phone", name: "OnePlus 13" };

    afterEach(() => script.remove());

    it("turns this phone on and off", async () => {
      await inApp({ id: null, isBlocked: false, isLimited: true, error: null });
      await mockPage();
      await browser.url("/settings");
      await panel("phone").$("button=Turn on").waitForExist();
      await expect(panel("browser")).not.toBeExisting();
      await mockPage([PHONE]);
      await panel("phone").$("button=Turn on").click();
      await expect($("main [role=status]")).toHaveText("This phone now gets notifications.");
      await expect(device("phone")).toHaveText(expect.stringContaining("(this phone)"));
      await panel("phone").$("button=Turn off").click();
      await expect($("main [role=status]")).toHaveText("This phone no longer gets notifications.");
    });

    it("says when Android stops them while the phone sleeps", async () => {
      await inApp({ id: "phone", isBlocked: false, isLimited: true, error: null });
      await mockPage([PHONE]);
      await browser.url("/settings");
      await expect(panel("phone")).toHaveText(expect.stringContaining("when it sleeps"));
      await panel("phone").$("button=Let it run").click();
      await expect(panel("phone")).toHaveText(expect.stringContaining("even while Engage is closed"));
    });
  });

  it("says how to allow them when Firefox is blocking them", async function () {
    if (!isFirefox()) this.skip();
    await mockPage();
    await browser.url("/settings");
    await panel("browser").$("button=Turn on").waitForExist();
    await standInForPush("denied");
    await panel("browser").$("button=Turn on").click();
    await expect($("main [role=alert]")).toHaveText(expect.stringContaining("Firefox is blocking"));
    await expect($$("tr[data-id]")).toBeElementsArrayOfSize(0);
  });
});
