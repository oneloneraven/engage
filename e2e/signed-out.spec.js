import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { SHARED_RELEASE, api, idsFor, quiet } from "./fixtures.js";

const NOTICE = "You've been signed out. What's here may be out of date.";
const NEW_TAB = "Sign in in a new tab, so what you've written stays here.";

const ids = () => idsFor(String(browser.capabilities.browserName));
const refresh = () => browser.execute(() => document.dispatchEvent(new Event("visibilitychange")));
const alert = () => $(".signed-out [role=alert]");
const signIn = () => $(".signed-out").$("a=Sign in again");
const note = () => $(".signed-out-note");
const shownCounts = (within = "nav[aria-label=Main]") =>
  browser.execute(
    s => [...document.querySelectorAll(`${s} .cs-nav-count`)].filter(count => count.checkVisibility()).length,
    within,
  );
const countsLoaded = () => browser.waitUntil(async () => (await shownCounts()) > 0);

/** Every request answered as Access answers a script's once the sign-in has expired. */
async function expire() {
  await quiet();
  const mock = await browser.mock(api("/api/*"));
  await mock.respond({}, { statusCode: 401, fetchResponse: false });
  return mock;
}

async function signedOutAt(path, ready) {
  await browser.url(path);
  await $(ready).waitForExist();
  const mock = await expire();
  await refresh();
  await expect(alert()).toHaveText(NOTICE);
  return mock;
}

/** Opens Sign in again's new tab and closes it. The mocks go first: one would hold up the new tab's requests. */
async function signInFromNewTab() {
  await browser.mockRestoreAll();
  const here = await browser.getWindowHandle();
  await signIn().click();
  await browser.waitUntil(async () => (await browser.getWindowHandles()).length === 2);
  const opened = (await browser.getWindowHandles()).find(handle => handle !== here);
  await browser.switchToWindow(opened);
  await browser.waitUntil(async () => (await browser.getUrl()).startsWith(browser.options.baseUrl));
  await browser.closeWindow();
  await browser.switchToWindow(here);
}

async function signedBackIn() {
  await browser.mockRestoreAll();
  await refresh();
  await expect(alert()).toHaveText("");
  await expect($(".signed-out a")).not.toBeExisting();
}

async function replyScreen() {
  await browser.url(`/items/${ids().email}`);
  await $("#reply-text").waitForExist();
  await $("#reply-text").setValue("Half a thought");
}

const top = selector =>
  browser.execute(s => Math.round(document.querySelector(s).getBoundingClientRect().top), selector);

describe("an expired sign-in", () => {
  afterEach(async () => {
    await browser.mockRestoreAll();
    await browser.setViewport({ width: 1280, height: 900 });
  });

  it("shows a notice and hides the counts when a refresh finds it, until a later one succeeds", async () => {
    await browser.url("/");
    await countsLoaded();
    const mock = await expire();
    await refresh();
    await expect(alert()).toHaveText(NOTICE);
    await expect($(".signed-out")).toHaveElementClass("banner");
    expect(await shownCounts()).toBe(0);
    await expect($(".cs-topbar time.updated")).toBeDisplayed();
    await expect(note()).toHaveText("");
    const sent = mock.calls[0].request.headers.find(({ name }) => name.toLowerCase() === "x-requested-with");
    expect(sent.value.value).toBe("XMLHttpRequest");
    await signedBackIn();
    await countsLoaded();
    expect(await shownCounts()).toBeGreaterThan(0);
  });

  it("announces it once, without moving focus", async () => {
    await browser.url("/");
    await countsLoaded();
    await browser.execute(() => document.querySelector("#nav-toggle-cl").focus());
    const mock = await expire();
    await refresh();
    await expect(alert()).toHaveText(NOTICE);
    await browser.execute(() => {
      window.announced = 0;
      new MutationObserver(records => {
        window.announced += records.length;
      }).observe(document.querySelector(".signed-out [role=alert]"), {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    const before = mock.calls.length;
    await refresh();
    await browser.waitUntil(() => mock.calls.length > before);
    await browser.pause(300);
    expect(await browser.execute(() => window.announced)).toBe(0);
    expect(await browser.execute(() => document.activeElement.id)).toBe("nav-toggle-cl");
  });

  it("reloads the page from Sign in again when nothing is half-written", async () => {
    await signedOutAt("/climbing-logbook", "#part-web-app");
    await browser.mockRestoreAll();
    await browser.execute(() => {
      window.stale = true;
    });
    await signIn().click();
    await browser.waitUntil(() => browser.execute(() => !window.stale));
    await expect($("#part-web-app")).toBeExisting();
    await expect(alert()).toHaveText("");
  });

  it("says so when an action finds it", async () => {
    await replyScreen();
    await expire();
    await $("button=Send reply").click();
    await expect($('[aria-label="Reply"] [role=alert]')).toHaveText(
      "You've been signed out: sign in again, then try that again.",
    );
    await expect(alert()).toHaveText(NOTICE);
    await expect($("#reply-text")).toHaveValue("Half a thought");
  });

  it("keeps a half-written reply, signing in from a new tab", async () => {
    await replyScreen();
    await expire();
    await refresh();
    await expect(note()).toHaveText(NEW_TAB);
    await expect(signIn()).toHaveAttribute("target", "_blank");
    await expect(signIn()).toHaveAttribute("rel", "noopener");

    await $("#reply-text").click();
    await browser.keys([Key.Ctrl, "a"]);
    await browser.keys(Key.Backspace);
    await expect(note()).toHaveText("");
    expect(await signIn().getAttribute("target")).toBe(null);
    await $("#reply-text").setValue("Half a thought");
    await expect(note()).toHaveText(NEW_TAB);

    await signInFromNewTab();

    await expect($("#reply-text")).toHaveValue("Half a thought");
    await signedBackIn();
    await expect($("#reply-text")).toHaveValue("Half a thought");
  });

  it("doesn't take being offline for being signed out", async () => {
    await browser.url("/");
    await countsLoaded();
    await browser.execute(() => {
      window.tries = 0;
      window.fetch = async () => {
        window.tries += 1;
        throw new TypeError("offline");
      };
    });
    await refresh();
    await browser.waitUntil(() => browser.execute(() => window.tries > 0));
    await browser.pause(500);
    await expect(alert()).toHaveText("");
    expect(await shownCounts()).toBeGreaterThan(0);
  });

  it("stays below the top bar as the page scrolls, on a computer and a phone", async () => {
    for (const width of [1280, 390]) {
      await browser.setViewport({ width, height: 400 });
      await signedOutAt("/climbing-logbook", "#part-web-app");
      expect(await top(".signed-out")).toBeGreaterThanOrEqual(await top(".cs-body"));
      await browser.execute(() => window.scrollTo(0, document.documentElement.scrollHeight));
      expect(await browser.execute(() => window.scrollY)).toBeGreaterThan(100);
      await expect($(".signed-out")).toBeDisplayedInViewport();
      expect(await top(".signed-out")).toBeLessThan(20);
      await browser.mockRestoreAll();
    }
  });

  it("shows with the phone menu open, and hides the counts there and in the page sheet", async () => {
    await browser.setViewport({ width: 390, height: 844 });
    await signedOutAt("/climbing-logbook", "#part-web-app");
    await $("button.page-picker").click();
    await expect($("dialog.sheet")).toBeDisplayed();
    expect(await shownCounts("dialog.sheet")).toBe(0);
    await browser.keys("Escape");
    await $("button[aria-label=Menu]").click();
    await expect(alert()).toBeDisplayedInViewport();
    expect(await shownCounts()).toBe(0);
    expect(await top(".signed-out")).toBeLessThan(await top("#main-nav"));
  });

  it("still counts a field as half-written with the phone menu over it", async () => {
    await browser.setViewport({ width: 390, height: 844 });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await $("#release-note").setValue("Not until Monday");
    await expire();
    await refresh();
    await expect(note()).toHaveText(NEW_TAB);
    await $("button[aria-label=Menu]").click();
    await expect($("#release-note")).not.toBeDisplayed();
    await expect(signIn()).toHaveAttribute("target", "_blank");
    await signInFromNewTab();
    await expect($("#release-note")).toHaveValue("Not until Monday");
  });

  it("keeps an edited issue draft whose panel is closed", async () => {
    await browser.url(`/items/${ids().email}`);
    const opener = $(".toolbar").$("aria/Create GitHub issue");
    const draft = await browser.mock(api("/api/items/*/issue-draft"));
    await draft.respond(
      { repo: "oneloneraven/deaftly", title: "Captions", body: "", labels: [] },
      { statusCode: 200, fetchResponse: false },
    );
    await opener.click();
    await $("#draft-title").setValue("Captions turned off");
    await $('[aria-label="GitHub issue draft"]').$("button=Cancel").click();
    await expire();
    await refresh();
    await expect(note()).toHaveText(NEW_TAB);
    await expect(signIn()).toHaveAttribute("target", "_blank");
  });
});
