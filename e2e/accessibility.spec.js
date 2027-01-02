import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { $, browser, expect } from "@wdio/globals";
import { SHARED_RELEASE, api, hubMocks, idsFor, quiet, releaseDetail } from "./fixtures.js";

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const PAGES = [
  { name: "Home", path: () => "/", ready: ".summary" },
  { name: "Product overview", path: () => "/climbing-logbook", ready: "#part-web-app" },
  { name: "Core Suite overview", path: () => "/core", ready: "#part-engage" },
  { name: "Core Suite releases", path: () => "/core/releases", ready: "#environments-title" },
  { name: "Beyond Borders overview", path: () => "/beyond-borders", ready: "#part-website" },
  { name: "Inbox", path: () => "/climbing-logbook/inbox", ready: "section:first-of-type > ul.rows li:first-child" },
  {
    name: "Inbox filtered to nothing",
    path: () => "/climbing-logbook/inbox?q=no-such-message",
    ready: ".status .empty",
  },
  { name: "Item", path: ids => `/items/${ids.hostile}`, ready: ".item-header .cs-title" },
  { name: "Item with consent", path: ids => `/items/${ids.consent}`, ready: ".item-header .cs-title" },
  {
    name: "Junk",
    path: () => "/climbing-logbook/inbox?state=junk",
    ready: "ul.rows li:first-child",
  },
  { name: "Releases", path: () => "/climbing-logbook/releases", ready: "#environments-title" },
  { name: "Release", path: () => `/climbing-logbook/releases/${SHARED_RELEASE}`, ready: "#release-title" },
  { name: "Health", path: () => "/climbing-logbook/health", ready: ".monitors tbody tr" },
  { name: "Usage", path: () => "/climbing-logbook/usage", ready: ".usage svg.sparkline" },
  { name: "Health not set up", path: () => "/deaftly/health", ready: ".setup-state" },
  { name: "Climbs not set up", path: () => "/climbing-logbook/climbs", ready: ".setup-state" },
  { name: "Testers", path: () => "/deaftly/testers", ready: "#testers-title" },
  { name: "Repositories", path: () => "/climbing-logbook/repositories", ready: ".passing li" },
  { name: "Other repositories", path: () => "/other-repositories", ready: ".run-line" },
  { name: "Settings", path: () => "/settings", ready: "#kinds-title" },
  { name: "Not found", path: () => "/no-such-page", ready: "h1.cs-title" },
];

/** On a phone the bar covers the end of the page until it's scrolled, so axe checks it in a window as tall as the page. */
async function violations() {
  const { width, height, page } = await browser.execute(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    page: document.documentElement.scrollHeight,
  }));
  if (width < 768 && page > height) await browser.setViewport({ width, height: page });
  await browser.execute(axeSource);
  const result = await browser.execute(
    tags => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
    WCAG_22_AA,
  );
  await browser.setViewport({ width, height });
  return result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(", ")}`);
}

async function openPromote() {
  await browser.url("/deaftly/releases");
  await $('button[data-promote="app"]').click();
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
          await $('section[aria-labelledby="decide-title"]').$("a=Approve in Coraxia").waitForExist();
          await browser.waitUntil(async () => mock.calls.length === 1);
          if (status !== 409 || body.error !== "release-not-approved-in-coraxia")
            await $(".release-detail").$("button*=Check again").waitForExist();
          expect(await violations()).toEqual([]);
          await browser.mockRestoreAll();
        });

      it("the confirmation to promote a beta has no WCAG 2.2 AA violations", async () => {
        await openPromote();
        await $("dialog.promote-dialog").waitForDisplayed();
        expect(await violations()).toEqual([]);
        await browser.keys("Escape");
      });

      it("the warning before releasing a version testers haven't had has no WCAG 2.2 AA violations", async () => {
        await browser.url("/");
        const counts = await browser.execute(async () => (await fetch("/api/counts")).json());
        const app = counts.byProduct.deaftly.signals.parts.find(part => part.id === "app");
        Object.assign(app.alpha, { status: "none", testers: "v1.16.3" });
        const mock = await browser.mock(api("/api/counts"));
        await mock.respond(counts);
        await openPromote();
        const dialog = $("dialog.promote-dialog");
        await dialog.waitForDisplayed();
        expect(await violations()).toEqual([]);
        await dialog.$("button=Release to Production").click();
        await dialog.$('input[type="checkbox"]').click();
        expect(await violations()).toEqual([]);
        await browser.keys("Escape");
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
          engagement: [
            {
              metric: "visits",
              label: "Visits",
              value: 12,
              series: [
                { day: "a", value: 1 },
                { day: "b", value: 3 },
              ],
              change: -4,
              link: "https://analytics.example/site",
              breakdown: false,
            },
            {
              metric: "downloads",
              label: "Downloads",
              value: 3,
              series: [{ day: "a", value: 3 }],
              change: null,
              link: null,
              breakdown: true,
            },
          ],
          beta: { version: "v2", production: "v1", since: new Date(now - 9 * 86_400_000).toISOString(), amber: true },
          parts: [
            {
              id: "web-app",
              name: "Web app",
              repos: ["oneloneraven/cl"],
              beta: {
                version: "v2",
                production: "v1",
                since: new Date(now - 9 * 86_400_000).toISOString(),
                amber: true,
              },
              production: { version: "v1", since: new Date(now - 30 * 86_400_000).toISOString() },
              requests: { errorRate: 0.02, p95Ms: 210 },
              internal: false,
              promoteRepo: "oneloneraven/cl",
              promotion: {
                target: "production",
                tag: "v2",
                since: new Date(now - 9 * 86_400_000).toISOString(),
                overdue: true,
              },
              health: {
                status: "failing",
                reason: "The app is down",
                link: "https://uptime.example/1",
                checkedAt: new Date(now).toISOString(),
              },
              engagement: [
                {
                  metric: "visits",
                  label: "Visits",
                  value: 12,
                  series: [],
                  change: -4,
                  link: "https://analytics.example/site",
                  breakdown: false,
                },
              ],
            },
          ],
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
          noProductRepositoriesFailing: [
            { repo: "oneloneraven/engage", name: "engage", failing: 2, stale: true, checks: [] },
          ],
          byProduct: {
            cl: {
              name: "Climbing Logbook",
              route: "climbing-logbook",
              colour: "gold",
              new: 1,
              open: 1,
              replyOwed: 1,
              releasesWaiting: 1,
              icon: "/products/cl.svg",
              hasInbox: true,
              hasUsage: true,
              hasRepositories: true,
              unread: 1,
              oldestReplyOwedAt: new Date(now - 3_600_000).toISOString(),
              latestMessageAt: null,
              signals,
              repositoriesFailing: [{ repo: "oneloneraven/cl", name: "cl", failing: 1, stale: false, checks: [] }],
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
        await $(".summary li[data-kind=release]").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("a product overview with every kind of row waiting has no WCAG 2.2 AA violations", async () => {
        const { counts, items, releases } = hubMocks({
          replyOwed: 4,
          repositoriesFailing: [{ repo: "oneloneraven/cl", name: "cl", failing: 1, stale: true, checks: [] }],
          signals: {
            health: { status: "failing", reason: "The app is down", link: "https://uptime.example/1", checkedAt: null },
            engagement: [
              {
                metric: "visits",
                label: "Visits",
                value: 12,
                series: [
                  { day: "a", value: 1 },
                  { day: "b", value: 3 },
                ],
                change: -4,
                link: "https://analytics.example/site",
                breakdown: false,
              },
            ],
            beta: {
              version: "v2",
              production: "v1",
              since: new Date(Date.now() - 9 * 86_400_000).toISOString(),
              amber: true,
            },
          },
        });
        await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
        await browser.mock(api("/api/items*")).then(mock => mock.respond(items));
        await browser.mock(api("/api/releases*")).then(mock => mock.respond(releases));
        await browser.url("/climbing-logbook");
        await $("tr[data-kind=release]").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the signed-out notice, with and without a half-written reply, has no WCAG 2.2 AA violations", async () => {
        const ids = idsFor(String(browser.capabilities.browserName));
        await browser.url(`/items/${ids.email}`);
        await $("#reply-text").waitForExist();
        await quiet();
        try {
          const mock = await browser.mock(api("/api/*"));
          await mock.respond({}, { statusCode: 401, fetchResponse: false });
          await browser.execute(() => document.dispatchEvent(new Event("visibilitychange")));
          await $(".signed-out a").waitForDisplayed();
          expect(await violations()).toEqual([]);
          await $("#reply-text").setValue("Half a thought");
          await expect($(".signed-out-note")).toHaveText(expect.stringContaining("new tab"));
          expect(await violations()).toEqual([]);
        } finally {
          await browser.mockRestoreAll();
        }
      });

      if (label === "phone") {
        it("the list of products has no WCAG 2.2 AA violations", async () => {
          await browser.url("/");
          await $("button[aria-label=Menu]").click();
          await $("#nav-toggle-deaftly").click();
          expect(await violations()).toEqual([]);
          await browser.execute(() => localStorage.clear());
        });

        it("the sheet of a product's pages has no WCAG 2.2 AA violations", async () => {
          await browser.url("/climbing-logbook");
          await $("button.page-picker").click();
          await $("dialog.sheet").waitForDisplayed();
          expect(await violations()).toEqual([]);
          await browser.keys("Escape");
        });
      }

      it("a usage breakdown has no WCAG 2.2 AA violations", async () => {
        await browser.mock(api("/api/products/climbing-logbook/usage/site-downloads")).then(mock =>
          mock.respond(
            {
              metric: "site-downloads",
              label: "Downloads from deaftly.com",
              span: "last-30-days",
              groups: [
                {
                  label: "Came from",
                  rows: [
                    { key: "/whats-new/", value: 30 },
                    { key: "", value: 4 },
                  ],
                },
                { label: "Country", rows: [] },
              ],
            },
            { statusCode: 200 },
          ),
        );
        await browser.url("/climbing-logbook/usage/site-downloads");
        await $('[aria-labelledby="breakdown-0"] tbody tr:first-child').waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the health page with a reason and every kind of monitor has no WCAG 2.2 AA violations", async () => {
        await browser.mock(api("/api/products/climbing-logbook")).then(mock =>
          mock.respond({
            slug: "cl",
            health: {
              status: "failing",
              reason: "The app is down",
              link: "https://uptime.example/1",
              checkedAt: "2026-11-28T10:00:00.000Z",
              monitors: ["down", "incident", "up", "paused"].map(status => ({
                name: `Monitor ${status}`,
                url: "https://uptime.example/1",
                status,
              })),
            },
            usage: [],
            requests: [],
            plan: {
              readAt: "2026-12-23T14:07:00.000Z",
              rows: [
                { metric: "requests", product: 32600, account: 195430, included: 10000000 },
                { metric: "cpu-ms", product: 125895, account: 1711128, included: 30000000 },
                { metric: "storage-bytes", product: 458752, account: 8884224, included: 5000000000 },
              ],
            },
            links: {
              dashboard: "https://dash.example/dashboard",
              errors: "https://dash.example/errors",
              latency: "https://dash.example/latency",
              countries: "https://dash.example/countries",
            },
            gated: [],
          }),
        );
        await browser.url("/climbing-logbook/health");
        await $(".monitors tbody tr:first-child").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the release lists and the climbs page with figures have no WCAG 2.2 AA violations", async () => {
        const at = ago => new Date(Date.now() - ago).toISOString();
        const release = (id, state, createdAt) => ({
          id,
          product: "cl",
          repo: "oneloneraven/climbing-logbook",
          ref: `v${id}`,
          sha: "abcdef1234567",
          environment: "production",
          state,
          createdAt,
        });
        await browser.mock(api("/api/releases*")).then(mock =>
          mock.respond({
            releases: [release("2.0.0", "pending", at(3_600_000)), release("1.9.0", "approved", at(86_400_000))],
          }),
        );
        await browser.url("/climbing-logbook/releases");
        await $("#history-title").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
        await browser.mock(api("/api/products/climbing-logbook/climbs")).then(mock =>
          mock.respond({
            setUp: true,
            climbs: 200,
            statuses: [
              { key: "send", climbs: 150 },
              { key: "flash", climbs: 50 },
            ],
            disciplines: [{ key: "boulder", climbs: 200 }],
          }),
        );
        await browser.url("/climbing-logbook/climbs");
        await $("#climbs-status").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the release page recorded before approvals moved to Coraxia has no WCAG 2.2 AA violations", async () => {
        const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
        await detail.respond(releaseDetail("pending"));
        await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
        await $('section[aria-labelledby="decide-title"]').waitForExist();
        await expect($('section[aria-labelledby="decide-title"]')).toHaveText(
          expect.stringContaining("re-run the job to approve it"),
        );
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the item page has none with the reply composer, issue draft and formatted view open", async () => {
        const ids = idsFor(String(browser.capabilities.browserName));
        await browser.url(`/items/${ids.email}`);
        await $(".item-header .cs-title").waitForExist();
        await $("#reply-text").click();
        expect(await violations()).toEqual([]);
        if (label === "phone") {
          await $(".toolbar").$("button=More actions").click();
          await $("dialog.sheet").waitForDisplayed();
          expect(await violations()).toEqual([]);
          await $("dialog.sheet").$("button=Create GitHub issue").click();
        } else await $(".toolbar").$("button=Create GitHub issue").click();
        await $("#draft-title").waitForExist();
        expect(await violations()).toEqual([]);
        await $("button=Show formatted").click();
        await $(".formatted iframe").waitForExist();
        expect(await violations()).toEqual([]);
      });
    });
  }
