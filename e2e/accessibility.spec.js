import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { $, browser, expect } from "@wdio/globals";
import { SHARED_RELEASE, api, idsFor, releaseDetail } from "./fixtures.js";

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const PAGES = [
  { name: "Home", path: () => "/", ready: "#products-title" },
  { name: "Product overview", path: () => "/climbing-logbook", ready: ".hub-card" },
  { name: "Core Suite overview", path: () => "/core", ready: ".hub-card" },
  { name: "Core Suite releases", path: () => "/core/releases", ready: "#waiting-title" },
  { name: "Beyond Borders overview", path: () => "/beyond-borders", ready: ".hub-card" },
  { name: "Inbox", path: () => "/climbing-logbook/inbox", ready: "ul.rows li:first-child" },
  {
    name: "Inbox filtered to nothing",
    path: () => "/climbing-logbook/inbox?q=no-such-message",
    ready: ".status .empty",
  },
  { name: "Item", path: ids => `/items/${ids.hostile}`, ready: ".item-title" },
  { name: "Item with consent", path: ids => `/items/${ids.consent}`, ready: ".item-title" },
  { name: "Junk", path: () => "/climbing-logbook/inbox?state=junk", ready: "ul.rows li:first-child" },
  { name: "Search", path: () => "/search?q=export", ready: ".search-results li:first-child" },
  { name: "Releases", path: () => "/climbing-logbook/releases", ready: "ul.rows li:first-child" },
  { name: "Release", path: () => `/climbing-logbook/releases/${SHARED_RELEASE}`, ready: "h2.item-title" },
  { name: "Health", path: () => "/climbing-logbook/health", ready: ".monitors li" },
  { name: "Usage", path: () => "/climbing-logbook/usage", ready: ".usage svg.sparkline" },
  { name: "Health not set up", path: () => "/deaftly/health", ready: ".setup-state" },
  { name: "Climbs not set up", path: () => "/climbing-logbook/climbs", ready: ".setup-state" },
  { name: "Repositories", path: () => "/repositories", ready: ".run-line" },
  { name: "Not found", path: () => "/no-such-page", ready: "h1.page-title" },
];

async function violations() {
  await browser.execute(axeSource);
  const result = await browser.execute(
    tags => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
    WCAG_22_AA,
  );
  return result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(", ")}`);
}

const WIDTHS = [
  { label: "phone", width: 375, height: 812 },
  { label: "desktop", width: 1280, height: 900 },
];

for (const colorScheme of ["light", "dark"])
  for (const { label, width, height } of WIDTHS) {
    describe(`${colorScheme} theme at ${label} width`, () => {
      before(async () => {
        await browser.setViewport({ width, height });
        await browser.emulate("colorScheme", colorScheme);
      });

      for (const { name, path, ready } of PAGES) {
        it(`${name} has no WCAG 2.2 AA violations`, async () => {
          await browser.url(path(idsFor(String(browser.capabilities.browserName))));
          await $(ready).waitForExist();
          expect(await violations()).toEqual([]);
        });
      }

      for (const [name, status, body] of [
        ["waiting for Coraxia's approval", 409, { error: "release-not-approved-in-coraxia" }],
        ["unable to confirm with Coraxia, with Check again", 502, { error: "coraxia-unavailable" }],
        ["approved in Coraxia for another commit", 409, { error: "release-approval-mismatch" }],
      ])
        it(`the release page ${name} has no WCAG 2.2 AA violations`, async () => {
          const mock = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/approve`), { method: "post" });
          await mock.respond(body, { statusCode: status });
          await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
          await $(".panel").$("a=Approve in Coraxia").waitForExist();
          await browser.waitUntil(async () => mock.calls.length === 1);
          if (status !== 409 || body.error !== "release-not-approved-in-coraxia")
            await $("button=Check again").waitForExist();
          expect(await violations()).toEqual([]);
          await browser.mockRestoreAll();
        });

      it("Home with every kind of row waiting has no WCAG 2.2 AA violations", async () => {
        const now = Date.now();
        const signals = {
          health: {
            status: "failing",
            reason: "The app is down",
            link: "https://uptime.example/1",
            checkedAt: new Date(now).toISOString(),
          },
          engagement: {
            label: "Visits",
            value: 12,
            series: [
              { day: "a", value: 1 },
              { day: "b", value: 3 },
            ],
            change: -4,
          },
          beta: { version: "v2", production: "v1", since: new Date(now - 9 * 86_400_000).toISOString(), amber: true },
        };
        const counts = await browser.mock(api("/api/counts"));
        await counts.respond({
          new: 1,
          open: 1,
          replyOwed: 1,
          releasesWaiting: 1,
          guardianConnected: true,
          guardianStandard: "v1.18.0",
          guardianRefreshedAt: new Date(now).toISOString(),
          oldestReplyOwedAt: new Date(now - 3_600_000).toISOString(),
          repositoriesFailing: 2,
          noProductRepositoriesFailing: [{ repo: "oneloneraven/engage", name: "engage", failing: 2, stale: true }],
          byProduct: {
            cl: {
              name: "Climbing Logbook",
              route: "climbing-logbook",
              colour: "gold",
              new: 1,
              open: 1,
              replyOwed: 1,
              releasesWaiting: 1,
              signals,
              repositoriesFailing: [{ repo: "oneloneraven/cl", name: "cl", failing: 1, stale: false }],
            },
          },
        });
        const items = await browser.mock(api("/api/items*"));
        await items.respond({
          items: [
            {
              id: "i1",
              product: "cl",
              kind: "feedback",
              subject: "x".repeat(60),
              contactName: null,
              replyOwedAt: new Date(now - 3_600_000).toISOString(),
            },
          ],
          next: null,
        });
        const releases = await browser.mock(api("/api/releases*"));
        await releases.respond({
          releases: [
            {
              id: "r1",
              product: "cl",
              repo: "oneloneraven/cl",
              ref: "v2",
              sha: "abcdef1234",
              environment: "production",
              state: "pending",
              createdAt: new Date(now - 3_600_000).toISOString(),
              approveUrl: "https://coraxia.example/approve",
            },
          ],
        });
        await browser.url("/");
        await $("tr[data-kind=release]").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the release page recorded before approvals moved to Coraxia has no WCAG 2.2 AA violations", async () => {
        const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
        await detail.respond(releaseDetail("pending"));
        await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
        await $(".panel").waitForExist();
        await expect($(".panel")).toHaveText(expect.stringContaining("re-run the job to approve it"));
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the item page has none with the reply composer, issue draft and formatted view open", async () => {
        const ids = idsFor(String(browser.capabilities.browserName));
        await browser.url(`/items/${ids.email}`);
        await $(".item-title").waitForExist();
        await $(".toolbar").$("button=Reply").click();
        expect(await violations()).toEqual([]);
        await $(".toolbar").$("button=Create GitHub issue").click();
        await $("#draft-title").waitForExist();
        expect(await violations()).toEqual([]);
        await $("button=Show formatted").click();
        await $(".formatted iframe").waitForExist();
        expect(await violations()).toEqual([]);
      });
    });
  }
