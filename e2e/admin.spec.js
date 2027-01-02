import { $, $$, browser, expect } from "@wdio/globals";
import {
  CONSENT_MESSAGE,
  HOSTILE_MESSAGE,
  ISSUE_URL,
  SHARED_OWED,
  SHARED_RELEASE,
  api,
  homeCounts,
  hubMocks,
  idsFor,
  releaseDetail,
} from "./fixtures.js";

const ids = () => idsFor(String(browser.capabilities.browserName));
const row = id => $(`li[data-id="${id}"]`);

async function listLoaded() {
  await browser.waitUntil(async () => (await $$("ul.rows li")).length > 0 || (await $$(".empty")).length > 0);
}

const CL_INBOX = "/climbing-logbook/inbox";
const DEAFTLY_INBOX = "/deaftly/inbox";

/** Opens an item through its old address, which sends you to it inside its product's hub. */
async function openItem(id) {
  await browser.url(`/items/${id}`);
  await $(".item-header .cs-title").waitForExist();
}

const decide = () => $('section[aria-labelledby="decide-title"]');
const toolbarButton = name => $(".toolbar").$(`button=${name}`);
const LONG_SUBJECT = "A very long subject that keeps going well past the cell width";

const pageOverflow = () =>
  browser.execute(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const isClipped = async element => browser.execute(el => el.scrollWidth > el.clientWidth, await element);
const sizeOf = async element => {
  const { width, height } = await element.getSize();
  return { width: Math.round(width), height: Math.round(height) };
};

function longItem(overrides = {}) {
  const at = new Date(Date.now() - 3_600_000).toISOString();
  return {
    id: "long",
    product: "cl",
    productName: "Climbing Logbook",
    kind: "feedback",
    source: "web",
    subject: LONG_SUBJECT,
    contactEmail: "sam@example.test",
    contactName: "Sam Lee",
    readAt: null,
    starred: false,
    junk: false,
    suspectedSpam: false,
    archivedAt: null,
    replyOwedAt: null,
    issueNumber: null,
    issueUrl: null,
    messageCount: 1,
    createdAt: at,
    lastActivityAt: at,
    preview: "I could not find the export button anywhere in the app",
    ...overrides,
  };
}

async function mockList(items) {
  const { counts } = hubMocks();
  await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
  await browser.mock(api("/api/items*")).then(mock => mock.respond({ items, next: null }));
}

afterEach(async () => {
  await browser.mockRestoreAll();
  await browser.execute(() => localStorage.clear());
});

describe("core suite styles", () => {
  it("loads the Core Suite styles and favicon", async () => {
    await browser.url("/");
    await expect(await browser.execute(() => getComputedStyle(document.body).fontFamily)).toContain(
      "Atkinson Hyperlegible Next",
    );
    const icon = await browser.execute(() => document.querySelector('link[rel="icon"]')?.href ?? "");
    await expect(icon.endsWith("/marks/e-32.png")).toBe(true);
    const status = await browser.execute(async url => (await fetch(url)).status, icon);
    await expect(status).toBe(200);
  });

  it("keeps the mark sprite rendered so its fire gradient paints", async () => {
    await browser.url("/");
    await $(".cs-brand .cs-mark").waitForExist();
    const display = await browser.execute(() => {
      const sprite = document.querySelector("#mark-e")?.closest("svg");
      return sprite ? getComputedStyle(sprite).display : "missing";
    });
    await expect(display).not.toBe("none");
    await expect(display).not.toBe("missing");
  });
});

describe("a page whose script didn't load", () => {
  const breakScript = () => browser.mock(api("/assets/index-*.js"));

  it("loads itself again, and opens", async () => {
    const mock = await breakScript();
    await mock.respond("", { statusCode: 404 });
    await browser.url("/");
    await expect($("#app")).toHaveText("Loading Engage…");
    await mock.restore();
    await $("nav[aria-label=Main]").waitForExist();
    await browser.waitUntil(
      async () => (await browser.execute(() => sessionStorage.getItem("engage.reloads"))) === "0",
    );
  });

  it("stops after five tries, and offers another", async () => {
    await browser.url("/");
    await browser.execute(() => sessionStorage.setItem("engage.reloads", "5"));
    const mock = await breakScript();
    await mock.respond("", { statusCode: 404 });
    await browser.url("/");
    await expect($("#app")).toHaveText(expect.stringContaining("Engage didn't load."));
    await mock.restore();
    await $("button=Try again").click();
    await $("nav[aria-label=Main]").waitForExist();
  });
});

describe("shell", () => {
  const navItem = name => $("nav[aria-label=Main]").$(`a*=${name}`);
  const navLink = href => $(`nav[aria-label=Main] a[href="${href}"]`);
  const navToggle = slug => $(`#nav-toggle-${slug}`);
  const navTitles = slug => $$(`#nav-pages-${slug} .cs-nav-text`).map(el => el.getText());

  async function withCounts(change) {
    await browser.url("/");
    const counts = await browser.execute(async () => (await fetch("/api/counts")).json());
    const mock = await browser.mock(api("/api/counts"));
    await mock.respond({ ...counts, ...change(counts) });
    await browser.url("/");
    await $(".cs-brand").waitForExist();
  }

  it("has the E mark and name and the sidebar, with each product's icon", async () => {
    await browser.url("/");
    await expect($(".cs-brand")).toHaveText("Engage");
    await expect($(".cs-brand .cs-mark svg")).toHaveAttribute("aria-hidden", "true");
    for (const [name, href] of [
      ["Home", "/"],
      ["Climbing Logbook", "/climbing-logbook"],
      ["Deaftly", "/deaftly"],
      ["Core Suite", "/core"],
      ["Beyond Borders", "/beyond-borders"],
      ["Other repositories", "/other-repositories"],
    ])
      await expect(navItem(name)).toHaveAttribute("href", href);
    for (const name of ["Climbing Logbook", "Deaftly", "Core Suite", "Beyond Borders", "One Lone Raven"]) {
      const image = navItem(name).$("img.product-icon");
      await expect(image).toHaveAttribute("alt", "");
      await browser.waitUntil(async () => browser.execute(el => el.complete && el.naturalWidth > 0, await image));
    }
    await expect(navItem("Home").$(".cs-nav-count.cs-danger")).toHaveText(expect.stringContaining("issue"));
    await expect(navItem("Home").$(".cs-nav-count:not(.cs-danger)")).toHaveText(expect.stringContaining("need you"));
  });

  it("falls back to a swatch for a product without an icon", async () => {
    await withCounts(counts => ({
      byProduct: { ...counts.byProduct, cl: { ...counts.byProduct.cl, icon: null } },
    }));
    await expect(navItem("Climbing Logbook").$(".cs-swatch")).toHaveAttribute("data-colour", "gold");
  });

  it("links nowhere to Coraxia from the top bar", async () => {
    await browser.url("/");
    await $(".cs-brand").waitForExist();
    await expect($$('.cs-topbar a[href^="http://127.0.0.1:4175"]')).toBeElementsArrayOfSize(0);
    await expect($(".cs-topbar")).not.toHaveText(expect.stringContaining("Coraxia"));
  });

  it("links to Guardian below the products, on a computer and a phone", async () => {
    try {
      for (const width of [1280, 375]) {
        await browser.setViewport({ width, height: 900 });
        await browser.url("/");
        if (width === 375) await $("button[aria-label=Menu]").click();
        await expect(navItem("Guardian")).toHaveAttribute("href", "http://127.0.0.1:4177");
        await expect(navItem("Guardian")).toBeDisplayed();
        await expect($("nav[aria-label=Main] > :last-child > :last-child")).toHaveText("Guardian");
      }
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("leaves Guardian out when its address isn't configured", async () => {
    await withCounts(() => ({ links: {} }));
    await expect(navItem("Other repositories")).toBeDisplayed();
    await expect(navItem("Guardian")).not.toBeExisting();
  });

  it("ends every count at the same place, on a computer and a phone", async () => {
    try {
      for (const width of [1280, 375]) {
        await browser.setViewport({ width, height: 900 });
        await withCounts(({ byProduct }) => ({
          byProduct: {
            ...byProduct,
            cl: { ...byProduct.cl, replyOwed: 1, unread: 0 },
            deaftly: { ...byProduct.deaftly, unread: 2 },
          },
          noProductRepositoriesFailing: [{ repo: "oneloneraven/x", failing: [] }],
        }));
        if (width === 375) await $("button[aria-label=Menu]").click();
        if ((await navToggle("cl").getAttribute("aria-expanded")) === "false") await navToggle("cl").click();
        const ends = await browser.execute(() =>
          [...document.querySelectorAll("nav[aria-label=Main] .cs-nav-count:last-child")]
            .filter(count => count.checkVisibility())
            .map(count => Math.round(count.getBoundingClientRect().right)),
        );
        expect(ends.length).toBeGreaterThan(2);
        expect(new Set(ends).size).toBe(1);
      }
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("says when it updated at the far end, except on a page that doesn't refresh itself", async () => {
    await browser.url("/");
    await expect($(".cs-topbar time.updated")).toHaveText(expect.stringMatching(/^Updated \d\d:\d\d$/));
    await expect($(".cs-topbar")).not.toHaveText(expect.stringContaining("repositories"));
    await navItem("Settings").click();
    await expect($("h1")).toHaveText("Settings");
    await expect($(".cs-topbar time.updated")).not.toBeDisplayed();
  });

  it("links to Settings and Guardian at the foot of the navigation, lined up with the products", async () => {
    try {
      for (const width of [1280, 375]) {
        await browser.setViewport({ width, height: 900 });
        await browser.url("/");
        if (width === 375) await $("button[aria-label=Menu]").click();
        await expect(navItem("Settings")).toBeDisplayed();
        await expect(navToggle("deaftly")).toBeDisplayed();
        const { icons, names } = await browser.execute(() => {
          const rows = [...document.querySelectorAll(".cs-nav-branch .cs-nav-row, .nav-foot > *")];
          const centre = (/** @type {Element | null} */ el) => {
            const { left, width } = /** @type {Element} */ (el).getBoundingClientRect();
            return Math.round(left + width / 2);
          };
          return {
            icons: rows.map(row => centre(row.querySelector(".product-icon, .nav-icon"))),
            names: rows.map(row =>
              Math.round(/** @type {Element} */ (row.querySelector(".cs-nav-text")).getBoundingClientRect().left),
            ),
          };
        });
        expect(icons.length).toBeGreaterThan(3);
        expect(new Set(icons).size).toBe(1);
        expect(new Set(names).size).toBe(1);
      }
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("comes back to Home from Engage's name", async () => {
    await browser.url("/climbing-logbook/inbox");
    await expect($(".cs-brand")).not.toHaveAttribute("aria-current");
    await $(".cs-brand").click();
    await expect($("h1")).toHaveText("Home");
    expect(new URL(await browser.getUrl()).pathname).toBe("/");
    await expect($(".cs-brand")).toHaveAttribute("aria-current", "page");
  });

  it("opens Home at the very top on a phone, with the top bar showing", async () => {
    await browser.setViewport({ width: 375, height: 480 });
    try {
      await browser.url("/climbing-logbook/releases");
      await browser.waitUntil(() =>
        browser.execute(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          return window.scrollY > 0;
        }),
      );
      await browser.execute(() =>
        /** @type {HTMLElement} */ (document.querySelector(".cs-topbar a[href='/']")).click(),
      );
      await expect($("h1")).toHaveText("Home");
      expect(await browser.execute(() => window.scrollY)).toBe(0);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("keeps Engage's name and the updated time whole at 360px", async () => {
    await browser.setViewport({ width: 360, height: 800 });
    try {
      await browser.url("/");
      await expect($(".cs-topbar time.updated")).toHaveText(expect.stringMatching(/^Updated/));
      await expect($(".cs-home")).toHaveText("Engage");
      await expect($(".cs-brand")).not.toBeDisplayed();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("marks the current page in the sidebar as the route changes", async () => {
    for (const path of ["/", "/other-repositories", "/climbing-logbook/inbox", "/deaftly", "/deaftly/testers"]) {
      await browser.url(path);
      const [, route, page] = path.split("/");
      if (route && route !== "other-repositories") {
        const closed = page ? `/${route}` : path;
        await expect($(`nav[aria-label=Main] .cs-nav-row a[href="${closed}"]`)).toHaveAttribute("aria-current", "page");
        await $(`nav[aria-label=Main] a[href="/${route}"] + button`).click();
      }
      await expect($("nav[aria-label=Main] [aria-current=page]")).toHaveAttribute("href", path);
      await expect($$("nav[aria-label=Main] [aria-current=page]")).toBeElementsArrayOfSize(1);
    }
  });

  it("opens a product you choose at its Overview, with the pages it can use", async () => {
    await browser.url("/");
    await expect(navToggle("deaftly")).toHaveAttribute("aria-expanded", "false");
    await expect($("#nav-pages-deaftly")).not.toBeDisplayed();
    await navItem("Deaftly").click();
    await expect($("h1")).toHaveText("Deaftly\nOverview");
    expect(new URL(await browser.getUrl()).pathname).toBe("/deaftly");
    await expect(navToggle("deaftly")).toHaveAttribute("aria-expanded", "true");
    expect(await navTitles("deaftly")).toEqual(["Overview", "Inbox", "Releases", "Health", "Testers"]);
    await navItem("Core Suite").click();
    expect(await navTitles("core")).toEqual(["Overview", "Releases", "Health", "Repositories"]);
    await navLink("/core/releases").click();
    await expect($("h1")).toHaveText("Core Suite\nReleases");
  });

  it("lists the products in their fixed order", async () => {
    await browser.url("/");
    await $("#nav-toggle-core").waitForExist();
    const order = await browser.execute(() =>
      [...document.querySelectorAll("nav[aria-label=Main] .cs-nav-branch")].map(branch => branch.dataset.product),
    );
    expect(order).toEqual(["core", "deaftly", "cl", "beyond-borders", "brand"]);
  });

  it("opens and closes a product with its arrow without leaving the page", async () => {
    await browser.url("/");
    await expect(navToggle("deaftly")).toHaveAttribute("aria-label", "Deaftly pages");
    await browser.execute(el => el.focus(), await navToggle("deaftly"));
    await browser.keys("Enter");
    await expect(navLink("/deaftly/releases")).toBeDisplayed();
    await expect(navToggle("deaftly")).toBeFocused();
    expect(new URL(await browser.getUrl()).pathname).toBe("/");
    await navToggle("deaftly").click();
    await expect(navLink("/deaftly/releases")).not.toBeDisplayed();
  });

  it("starts with every product closed, even on a product's page, and opens one you move to", async () => {
    await browser.url("/");
    await navToggle("deaftly").click();
    await expect(navToggle("deaftly")).toHaveAttribute("aria-expanded", "true");
    await browser.url("/deaftly/releases");
    await $("#environments-title").waitForExist();
    await expect(navItem("Deaftly")).toHaveAttribute("aria-current", "page");
    await expect($$('nav[aria-label=Main] .cs-nav-toggle[aria-expanded="true"]')).toBeElementsArrayOfSize(0);
    await $(".cs-brand").click();
    await expect($("h1")).toHaveText("Home");
    await $('.summary li[data-product="cl"][data-kind="post"] a').click();
    await expect(navToggle("cl")).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps products closed when an old address sends you into one", async () => {
    await browser.url(`/items/${SHARED_OWED}`);
    await $(".item-header .cs-title").waitForExist();
    await expect(navToggle("cl")).toHaveAttribute("aria-expanded", "false");
  });

  it("counts what needs you once: on a closed product, or on an open product's pages", async () => {
    await withCounts(counts => ({
      noProductRepositoriesFailing: [
        { repo: "oneloneraven/project-bootstrap", name: "project-bootstrap", failing: 1, stale: false, checks: [] },
      ],
      byProduct: {
        cl: {
          ...counts.byProduct.cl,
          replyOwed: 2,
          unread: 5,
          releasesWaiting: 1,
          hasRepositories: true,
          repositoriesFailing: [
            { repo: "oneloneraven/climbing-logbook", name: "climbing-logbook", failing: 3, stale: false, checks: [] },
          ],
          signals: {
            health: { status: "failing", reason: "Down", link: null, checkedAt: null },
            engagement: [],
            beta: null,
            parts: [],
          },
        },
      },
    }));
    const countsOn = async link =>
      (await link.$$(".cs-nav-count").map(el => el.getText())).map(t => t.replace(/\s+/g, " "));
    await expect(navItem("Climbing Logbook")).toBeDisplayed();
    expect(await countsOn(navItem("Climbing Logbook"))).toEqual(["1 issue", "4 need you", "5 unread"]);
    expect(await countsOn(navItem("Home"))).toEqual(["1 issue", "5 need you"]);
    expect(await countsOn(navItem("Other repositories"))).toEqual(["1 failing"]);
    await navToggle("cl").click();
    expect(await countsOn(navItem("Climbing Logbook"))).toEqual([]);
    expect(await countsOn(navLink("/climbing-logbook/inbox"))).toEqual(["2 owed a reply", "5 unread"]);
    expect(await countsOn(navLink("/climbing-logbook/releases"))).toEqual(["1 need you"]);
    expect(await countsOn(navLink("/climbing-logbook/health"))).toEqual(["1 failing"]);
    expect(await countsOn(navLink("/climbing-logbook/repositories"))).toEqual(["1 failing"]);
  });

  it("sends the old Search and Releases addresses to Home", async () => {
    for (const path of ["/search?q=export", "/releases", "/inbox?q=export"]) {
      await browser.url(path);
      await expect($("h1")).toHaveText("Home");
      expect(new URL(await browser.getUrl()).pathname).toBe("/");
    }
  });

  it("opens deep links inside the shell with the right item current", async () => {
    const openCl = () => navToggle("cl").click();
    await browser.url(`/items/${SHARED_OWED}`);
    await $(".item-header .cs-title").waitForExist();
    await expect($(".cs-app .cs-main .item-header .cs-title")).toBeExisting();
    await openCl();
    await expect(navLink(CL_INBOX)).toHaveAttribute("aria-current", "page");
    await browser.url(`/releases/${SHARED_RELEASE}`);
    await $("#release-title").waitForExist();
    await expect($(".cs-app .cs-main #release-title")).toBeExisting();
    await openCl();
    await expect(navLink("/climbing-logbook/releases")).toHaveAttribute("aria-current", "page");
    await browser.url("/inbox?product=deaftly");
    await browser.waitUntil(async () => (await browser.getUrl()).includes("/deaftly"));
    await navToggle("deaftly").click();
    await expect(navLink(DEAFTLY_INBOX)).toHaveAttribute("aria-current", "page");
  });
});

const section = id => $(`.summary section.${id}`);
const needsRow = kind => $(`.summary li[data-kind="${kind}"]`);
const postRow = slug => $(`.summary li[data-kind="post"][data-product="${slug}"]`);
const headings = () => $$(".summary h2").map(el => el.getText());

const PRODUCT_COUNTS = { new: 0, open: 0, replyOwed: 0 };
const NO_ITEMS = { items: [], next: null };

async function mockHome({ counts, items = NO_ITEMS, releases = { releases: [] } }) {
  await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
  await browser.mock(api("/api/items*")).then(mock => mock.respond(items));
  await browser.mock(api("/api/releases?*")).then(mock => mock.respond(releases));
}

const waitingRelease = (id, rest = {}) => ({
  id,
  product: "cl",
  productName: "Climbing Logbook",
  repo: "oneloneraven/climbing-logbook",
  ref: "v2.0.0",
  sha: "abcdef1234567",
  environment: "production",
  state: "pending",
  createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  approveUrl: `https://coraxia.example/approve?release=${id}`,
  ...rest,
});

const hoursAgo = hours => new Date(Date.now() - hours * 3_600_000).toISOString();

describe("home", () => {
  it("says what's waiting from the real data, with no tables", async () => {
    await browser.url("/");
    await expect($("h1")).toHaveText("Home");
    await expect(needsRow("release")).toBeExisting();
    await expect(section("post").$("h2")).toHaveText("There is post waiting for you.");
    await expect($("main table")).not.toBeExisting();
  });

  it("puts out fires first, then releases, then the post", async () => {
    const counts = homeCounts({
      releasesWaiting: 1,
      guardianConnected: true,
      noProductRepositoriesFailing: [
        { repo: "oneloneraven/engage", name: "engage", failing: 2, stale: false, checks: TWO_CHECKS },
      ],
    });
    await mockHome({ counts, releases: { releases: [waitingRelease("r1")] } });
    await browser.url("/");
    await expect(section("fires").$("h2")).toHaveText("Things are on fire.");
    await expect(section("fires").$("p")).toHaveText("Put out the things that are on fire. With haste.");
    expect(await headings()).toEqual([
      "Things are on fire.",
      "A fledgling is ready to leave the nest.",
      "There is post waiting for you.",
    ]);
    const health = needsRow("health");
    await expect(health.$("a")).toHaveText("Website is degraded");
    await expect(health.$("a")).toHaveAttribute("href", "/deaftly/health");
    await expect(health.$(".muted")).toHaveText("Deaftly · 2 of 5 regions failing");
    const repository = needsRow("repository");
    await expect(repository.$("a")).toHaveText("engage has 2 checks failing");
    await expect(repository.$("a")).toHaveAttribute("href", "/other-repositories#oneloneraven/engage");
    await expect(repository.$(".muted")).toHaveText("Default branch ruleset, Labels");
  });

  it("is all quiet when nothing needs you", async () => {
    await mockHome({ counts: { new: 0, open: 0, replyOwed: 0, releasesWaiting: 0, byProduct: {} } });
    await browser.url("/");
    await expect(section("calm").$("h2")).toHaveText("All quiet in the nest.");
    await expect(section("calm").$("p")).toHaveText(
      "Nothing is on fire, the post is answered and every fledgling has flown.",
    );
    expect(await headings()).toHaveLength(1);
    await expect($(".summary ul")).not.toBeExisting();
  });

  it("lists waiting releases oldest first, each with its part, and Approve where it can be approved", async () => {
    const deaftly = { product: "deaftly", productName: "Deaftly", repo: "oneloneraven/deaftly-website" };
    await mockHome({
      counts: homeCounts({ releasesWaiting: 3 }),
      releases: {
        releases: [
          waitingRelease("r1", { ...deaftly, ref: "v3.0.0", createdAt: hoursAgo(1) }),
          waitingRelease("r2", { ref: "v2.0.0", createdAt: hoursAgo(2), approveUrl: null }),
          waitingRelease("r3", { ...deaftly, ref: "v1.0.0", createdAt: hoursAgo(3) }),
        ],
      },
    });
    await browser.url("/");
    await expect(section("fledglings").$("h2")).toHaveText("3 fledglings are ready to leave the nest.");
    const rows = $$('.summary li[data-kind="release"]');
    await expect(rows).toBeElementsArrayOfSize(3);
    expect(await rows.map(row => row.$(".going-on a").getText())).toEqual([
      "Website v1.0.0",
      "Climbing Logbook v2.0.0",
      "Website v3.0.0",
    ]);
    await expect(rows[0].$(".going-on .muted")).toHaveText("Deaftly · To production · Waiting 3 hours");
    await expect(rows[1].$(".going-on .muted")).toHaveText("To production · Waiting 2 hours");
    await expect(rows[0].$("a*=Approve")).toHaveAttribute("href", "https://coraxia.example/approve?release=r3");
    await expect(rows[1].$("a*=Approve")).not.toBeExisting();
    await expect(rows[1].$(".going-on a")).toHaveAttribute("href", "/climbing-logbook/releases/r2");
  });

  it("counts each product's post, those owed a reply first, and opens what it counts", async () => {
    const counts = homeCounts();
    const { cl, deaftly } = counts.byProduct;
    Object.assign(cl, { replyOwed: 0, unread: 6, oldestReplyOwedAt: null });
    Object.assign(deaftly, { replyOwed: 2, unread: 1, oldestReplyOwedAt: hoursAgo(73) });
    await mockHome({ counts });
    await browser.url("/");
    const rows = $$('.summary li[data-kind="post"]');
    await expect(rows).toBeElementsArrayOfSize(2);
    await expect(rows[0].$("a")).toHaveText("Deaftly");
    await expect(rows[0].$("a")).toHaveAttribute("href", `${DEAFTLY_INBOX}?state=reply-owed`);
    await expect(rows[0].$(".muted")).toHaveText("2 owed a reply, the oldest for 3 days · 1 unread");
    await expect(rows[1].$("a")).toHaveAttribute("href", CL_INBOX);
    await expect(rows[1].$(".muted")).toHaveText("6 unread");
  });

  it("says how long a single reply has been owed", async () => {
    await mockHome({ counts: homeCounts() });
    await browser.url("/");
    await expect(postRow("cl").$(".muted")).toHaveText("1 owed a reply for 30 minutes");
  });

  it("opens what a row names from anywhere on it", async () => {
    await browser.url("/");
    await postRow("cl").click({ x: 200 });
    await expect($("h1")).toHaveText(expect.stringContaining("Inbox"));
  });

  it("fits at 360px and 1280px with long names", async () => {
    const counts = homeCounts();
    const [, website] = counts.byProduct.deaftly.signals.parts;
    website.health.reason = "averylongreasonwithnospaces".repeat(8);
    await mockHome({
      counts,
      releases: { releases: [waitingRelease("r1", { ref: "v10.100.1000-rc.12-and-a-good-deal-more" })] },
    });
    try {
      for (const width of [360, 1280]) {
        await browser.setViewport({ width, height: 800 });
        await browser.url("/");
        await needsRow("release").waitForExist();
        expect(await pageOverflow()).toBeLessThanOrEqual(0);
      }
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("shows the product's icon in its hub's title", async () => {
    await browser.url("/climbing-logbook");
    await expect($("h1.cs-title img.product-icon")).toHaveAttribute("src", "/products/cl.svg");
    await expect($("h1.cs-title img.product-icon")).toHaveAttribute("alt", "");
    await expect($("h1.cs-title .cs-swatch")).not.toBeExisting();
  });
});

describe("promotions and issues", () => {
  const daysAgo = days => hoursAgo(days * 24);
  const ready = (target, tag, days, overdue = false) => ({ target, tag, since: daysAgo(days), overdue });
  const OVERDUE = ready("production", "v1.15.0", 9, true);
  const READY = ready("alpha", "v1.17.0", 3);

  /** Climbing Logbook with an overdue promotion, a failed and a waiting release; Deaftly with one ready. */
  function promotionCounts({ overdue = OVERDUE, waiting = READY, failed = 1 } = {}) {
    const counts = homeCounts({ releasesWaiting: 0 });
    const { cl, deaftly } = counts.byProduct;
    const [web] = cl.signals.parts;
    const [app, website] = deaftly.signals.parts;
    Object.assign(cl, { replyOwed: 0, releasesFailed: failed });
    web.promotion = overdue;
    app.promotion = waiting;
    website.health = { ...website.health, status: "failing", reason: "Down" };
    return counts;
  }

  const countsOn = async selector => {
    const badges = await $(selector).$$(".cs-nav-count");
    return badges.map(async badge => [
      (await badge.getText()).replace(/\s+/g, " "),
      ((await badge.getAttribute("class")) ?? "").replace("cs-nav-count", "").trim(),
    ]);
  };
  const productRow = href => `nav[aria-label=Main] .cs-nav-row a[href="${href}"]`;
  const pageRow = href => `nav[aria-label=Main] .cs-nav-children a[href="${href}"]`;
  const HOME = 'nav[aria-label=Main] a.cs-nav-item[href="/"]';
  const spoken = async element => (await element.getText()).replace(/\s+/g, " ");

  it("counts issues in red and what needs you in orange, on Releases, on a closed product and on Home", async () => {
    await mockHome({ counts: promotionCounts() });
    await browser.url("/");
    await section("fires").$('li[data-kind="promotion"]').waitForExist();
    expect(await countsOn(HOME)).toEqual([
      ["3 issues", "cs-danger"],
      ["1 need you", ""],
    ]);
    expect(await countsOn(productRow("/climbing-logbook"))).toEqual([["2 issues", "cs-danger"]]);
    expect(await countsOn(productRow("/deaftly"))).toEqual([
      ["1 issue", "cs-danger"],
      ["1 need you", ""],
    ]);
    await $("#nav-toggle-cl").click();
    await $("#nav-toggle-deaftly").click();
    expect(await countsOn(pageRow("/climbing-logbook/releases"))).toEqual([["2 failed or overdue", "cs-danger"]]);
    expect(await countsOn(pageRow("/deaftly/releases"))).toEqual([["1 need you", ""]]);
    expect(await countsOn(pageRow("/deaftly/health"))).toEqual([["1 failing", "cs-danger"]]);
  });

  it("counts nothing for a promotion that has gone", async () => {
    await mockHome({ counts: promotionCounts({ overdue: null, waiting: null, failed: 0 }) });
    await browser.url("/");
    await expect(section("fires")).toBeExisting();
    await expect(needsRow("promotion")).not.toBeExisting();
    expect(await countsOn(HOME)).toEqual([["1 issue", "cs-danger"]]);
    expect(await countsOn(productRow("/climbing-logbook"))).toEqual([]);
  });

  it("puts an overdue promotion on fire on Home, and one that isn't with the fledglings, each with Promote", async () => {
    await mockHome({ counts: promotionCounts() });
    await browser.url("/");
    const fire = section("fires").$('li[data-kind="promotion"]');
    await expect(fire.$(".going-on a")).toHaveText("Web app v1.15.0 is ready to promote");
    await expect(fire.$(".going-on a")).toHaveAttribute("href", "/climbing-logbook/releases");
    await expect(fire.$(".going-on .muted")).toHaveText("Climbing Logbook · To Production · Waiting 9 days");
    const promote = fire.$(".row-actions a");
    expect(await spoken(promote)).toBe("Promote v1.15.0 for Web app");
    await expect(promote).toHaveAttribute("href", "/climbing-logbook/releases");
    await expect(promote).toHaveElementClass("cs-primary");
    await expect(section("fledglings").$("h2")).toHaveText("A fledgling is ready to leave the nest.");
    const fledgling = section("fledglings").$('li[data-kind="promotion"]');
    await expect(fledgling.$(".going-on .muted")).toHaveText("Deaftly · To Alpha · Waiting 3 days");
    await expect(fledgling.$(".row-actions a")).toHaveElementClass("cs-primary");
  });

  it("is never all quiet while a promotion is ready", async () => {
    const counts = homeCounts({ releasesWaiting: 0 });
    const { cl, deaftly } = counts.byProduct;
    Object.assign(cl, { replyOwed: 0 });
    deaftly.signals.parts = [{ ...deaftly.signals.parts[0], promotion: READY }];
    await mockHome({ counts });
    await browser.url("/");
    await expect(section("fledglings").$("h2")).toHaveText("A fledgling is ready to leave the nest.");
    await expect(section("calm")).not.toBeExisting();
  });

  it("lists a promotion in its product's Needs you, overdue after health and the rest after releases", async () => {
    const counts = promotionCounts();
    const [web] = counts.byProduct.cl.signals.parts;
    web.health = { ...web.health, status: "degraded", reason: "Slow" };
    counts.byProduct.cl.signals.parts.push({ ...web, id: "api", name: "API", promotion: READY, repos: [] });
    web.repos = [];
    await mockHome({ counts, releases: { releases: [waitingRelease("r1")] } });
    await browser.url("/climbing-logbook");
    await hubRow("release").waitForExist();
    const kinds = await $$('section[aria-labelledby="needs-title"] tbody tr').map(row => row.getAttribute("data-kind"));
    expect(kinds).toEqual(["health", "health", "promotion", "release", "promotion"]);
    const first = $$('section[aria-labelledby="needs-title"] tr[data-kind="promotion"]')[0];
    await expect(first.$(".what a")).toHaveText("Web app v1.15.0 is ready to promote");
    expect(await spoken(first.$(".cs-actions a"))).toBe("Promote v1.15.0 for Web app");
    await expect(first.$(".cs-actions a")).toHaveAttribute("href", "/climbing-logbook/releases");
  });

  it("leaves out a promotion this tab has just started", async () => {
    const counts = promotionCounts({ overdue: null, failed: 0 });
    const app = counts.byProduct.deaftly.signals.parts[0];
    Object.assign(app, {
      promoteRepo: "oneloneraven/deaftly",
      beta: { version: "v1.17.0", production: "v1.16.4", since: daysAgo(3), releases: 1, amber: false },
      promotion: ready("production", "v1.17.0", 3),
    });
    await mockHome({ counts });
    const mock = await browser.mock(api("/api/products/deaftly/parts/app/promote"), { method: "post" });
    await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202, fetchResponse: false });
    await browser.url("/");
    await expect(needsRow("promotion")).toBeExisting();
    await $(productRow("/deaftly")).click();
    await $(pageRow("/deaftly/releases")).click();
    await $('button[data-promote="app"]').click();
    await $("dialog.promote-dialog").$("button=Release to Production").click();
    await $(".environments .starting").waitForExist();
    await $(".cs-brand").click();
    await expect(section("fires")).toBeExisting();
    await expect(needsRow("promotion")).not.toBeExisting();
  });
});

const panelOf = id => $(`section[aria-labelledby="${id}"]`);
const hubRow = kind => panelOf("needs-title").$(`tr[data-kind="${kind}"]`);

async function mockHub(product = {}, extra = {}) {
  const { counts, items, releases } = hubMocks(product);
  await mockHome({ counts, items: extra.items ?? items, releases: extra.releases ?? releases });
}

const failedCheck = (id, title, reason, fix = null, exceptionPath = null) => ({
  id,
  title,
  reason,
  fix,
  exceptionPath,
});
const TWO_CHECKS = [
  failedCheck("ruleset", "Default branch ruleset", "`e2e` isn't a required check"),
  failedCheck("labels", "Labels", "A label is missing"),
];

describe("home cards", () => {
  const SHORT = "Passkeys";
  const LONG =
    "The nightly backup of the logbook database has not finished for two days and the last good copy is from Sunday";
  const alpha = (id, changes) =>
    waitingRelease(id, { environment: "release", ref: "v2.1.0", alphaTag: "v2.1.0", ...changes });
  const approved = { state: "approved", decidedAt: new Date().toISOString(), outcome: null };

  async function cards() {
    const repository = (name, reason) => ({
      repo: `oneloneraven/${name}`,
      name,
      failing: 1,
      stale: false,
      checks: [{ id: "x", title: "Backup", reason, fix: null }],
    });
    const counts = homeCounts({
      releasesWaiting: 1,
      guardianConnected: true,
      noProductRepositoriesFailing: [repository("one-line", SHORT), repository("two-line", LONG)],
    });
    const releases = [
      alpha("flown", { ...approved, outcome: "live", endedAt: new Date().toISOString() }),
      alpha("going", approved),
      waitingRelease("waiting"),
    ];
    await mockHome({ counts, releases: { releases } });
    await browser
      .mock(api("/api/releases/going/progress"))
      .then(mock =>
        mock.respond({ release: releases[1], step: "deploying" }, { statusCode: 200, fetchResponse: false }),
      );
  }

  const measure = () =>
    browser.execute(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll(".summary li")].map(card => {
        const title = card.querySelector(".going-on > a");
        const style = getComputedStyle(title);
        const context = document.createElement("canvas").getContext("2d");
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const probe = document.createElement("span");
        probe.style.display = "inline-block";
        title.prepend(probe);
        const capTop = probe.getBoundingClientRect().bottom - context.measureText("H").actualBoundingBoxAscent;
        probe.remove();
        const box = card.getBoundingClientRect();
        const last = card.lastElementChild.getBoundingClientRect();
        const steps = [...card.querySelectorAll(".steps > span")].map(step => step.getBoundingClientRect());
        const note = card.querySelector(".going-on > .muted");
        return {
          id: card.dataset.release ?? title.lastChild.textContent,
          noteLines: Math.round(note.getBoundingClientRect().height / 19.5),
          iconOff: card.firstElementChild.getBoundingClientRect().top - capTop,
          trailingOff: last.top + last.height / 2 - (box.top + box.height / 2),
          tops: steps.map(step => step.top),
          stepsRight: steps.length ? Math.max(...steps.map(step => step.right)) : 0,
          cardRight: box.right,
          overlaps: steps.some(
            step =>
              step.right > last.left && step.left < last.right && step.bottom > last.top && step.top < last.bottom,
          ),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
    });

  for (const width of [320, 360, 375, 1280]) {
    it(`at ${width}px tops the icon with the title's capitals and keeps the steps on one line`, async () => {
      await browser.setViewport({ width, height: 900 });
      try {
        await cards();
        await browser.url("/");
        await $('.summary li[data-release="going"] .steps .now').waitForExist();
        const found = await measure();
        console.log("cards", width, JSON.stringify(found));
        expect(found.filter(card => card.tops.length === 3).length).toBe(2);
        expect(found.some(card => card.noteLines === 1)).toBe(true);
        if (width < 768) expect(found.some(card => card.noteLines >= 2)).toBe(true);
        for (const card of found) {
          expect(Math.abs(card.iconOff)).toBeLessThanOrEqual(1);
          expect(new Set(card.tops).size).toBeLessThanOrEqual(1);
          expect(card.stepsRight).toBeLessThanOrEqual(card.cardRight);
          expect(card.overlaps).toBe(false);
          expect(card.overflow).toBeLessThanOrEqual(0);
          if (!card.tops.length) expect(Math.abs(card.trailingOff)).toBeLessThanOrEqual(1);
        }
      } finally {
        await browser.setViewport({ width: 1280, height: 900 });
      }
    });
  }
});

describe("product hub", () => {
  it("names the product and the page you're on", async () => {
    for (const [path, title] of [
      ["/climbing-logbook/inbox", "Inbox"],
      ["/climbing-logbook/releases", "Releases"],
      ["/climbing-logbook/health", "Health"],
      ["/climbing-logbook/usage", "Usage"],
      ["/climbing-logbook/climbs", "Climbs"],
      ["/climbing-logbook/repositories", "Repositories"],
    ]) {
      await browser.url(path);
      await expect($("h1.cs-title")).toHaveText(`Climbing Logbook\n${title}`);
    }
  });

  it("has the swatch and name on the overview, with no health beside them and no tabs", async () => {
    await mockHub();
    await browser.url("/climbing-logbook");
    const title = $("h1.cs-title");
    await expect(title).toHaveText("Climbing Logbook\nOverview");
    await expect(title.$(".cs-swatch")).toHaveAttribute("data-colour", "gold");
    await expect($(".cs-page-header .cs-pill")).not.toBeExisting();
    await expect($(".cs-tabs, .hub-menu")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("shows a product with no colour and no data", async () => {
    await mockHome({
      counts: {
        ...PRODUCT_COUNTS,
        releasesWaiting: 0,
        byProduct: { cl: { name: "Climbing Logbook", route: "climbing-logbook", colour: null, ...PRODUCT_COUNTS } },
      },
    });
    await browser.url("/climbing-logbook");
    await expect($("h1.cs-title")).toHaveText("Climbing Logbook\nOverview");
    await expect($(".cs-page-header .cs-pill")).not.toBeExisting();
    await expect(panelOf("needs-title")).toHaveText(expect.stringContaining("Nothing needs you here."));
    await browser.mockRestoreAll();
  });

  it("shows not found for a page the product can't use", async () => {
    for (const path of ["/core/inbox", "/core/usage", "/beyond-borders/repositories"]) {
      await browser.url(path);
      await expect($("h1.cs-title")).toHaveText("Not found");
    }
  });

  it("shows what needs you here as a table, without the Product column", async () => {
    await mockHub();
    await browser.url("/climbing-logbook");
    await expect(panelOf("needs-title").$("h2")).toHaveText("Needs you");
    const headings = await panelOf("needs-title")
      .$$("thead th")
      .map(th => th.getText());
    expect(headings).toEqual(["What", "Detail", "Waiting", "Action"]);
    await expect(hubRow("reply").$(".what a")).toHaveAttribute("href", `${CL_INBOX}/long`);
    const release = hubRow("release");
    await expect(release.$('.what a[href="/climbing-logbook/releases/r1"]')).toHaveText(
      "v2.0.0 is waiting to go to production",
    );
    await expect(release.$("a*=Review")).toHaveAttribute("href", "/climbing-logbook/releases/r1");
    await expect(release.$("a*=Approve release")).toHaveAttribute("href", "https://coraxia.example/approve?release=r1");
    await expect(release.$("a*=Approve release")).toHaveElementClass("cs-attention");
    await expect($(".queue, .chips, .hub-card")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("says why a failing product and a failing repository need you", async () => {
    await mockHub(
      {
        replyOwed: 5,
        repositoriesFailing: [
          {
            repo: "oneloneraven/climbing-logbook",
            name: "climbing-logbook",
            failing: 2,
            stale: true,
            checks: TWO_CHECKS,
          },
        ],
        signals: {
          health: {
            status: "failing",
            reason: "Climbing Logbook app is down",
            link: "https://uptime.example/monitors/1",
            checkedAt: new Date().toISOString(),
          },
          engagement: [],
          beta: null,
        },
      },
      {},
    );
    await browser.url("/climbing-logbook");
    await expect(hubRow("more")).not.toBeExisting();
    const health = hubRow("health");
    await expect(health).toHaveText(expect.stringContaining("Climbing Logbook is failing"));
    await expect(health).toHaveText(expect.stringContaining("Climbing Logbook app is down"));
    await expect(health.$("a*=Open in Better Stack")).toHaveAttribute("href", "https://uptime.example/monitors/1");
    await expect(health.$("a*=Open in Better Stack")).toHaveAttribute("rel", "noopener noreferrer");
    const repository = hubRow("repository");
    await expect(repository.$(".what a")).toHaveText("climbing-logbook has 2 checks failing");
    await expect(repository).toHaveText(
      expect.stringContaining("Default branch ruleset, Labels. Last checked over 36 hours ago."),
    );
    await expect(repository.$("a*=Review")).toHaveAttribute(
      "href",
      "/climbing-logbook/repositories#oneloneraven/climbing-logbook",
    );
    await browser.mockRestoreAll();
  });

  for (const [width, height] of [
    [375, 812],
    [360, 800],
  ])
    it(`at ${width}px stacks what needs you here, with nothing cut off or scrolling sideways`, async () => {
      await browser.setViewport({ width, height });
      try {
        await mockHub({
          repositoriesFailing: [
            {
              repo: "oneloneraven/climbing-logbook",
              name: "climbing-logbook",
              failing: 2,
              stale: true,
              checks: TWO_CHECKS,
            },
          ],
        });
        await browser.url("/climbing-logbook");
        const release = hubRow("release");
        await expect(release.$("a*=Approve release")).toBeDisplayed();
        await expect(release.$("td.cs-num")).toHaveText("2 hours");
        await expect(hubRow("repository").$("td.cs-num")).not.toBeDisplayed();
        const lefts = await browser.execute(() =>
          [...document.querySelectorAll(".hub-needs td")]
            .filter(td => td.offsetParent)
            .map(td => getComputedStyle(td).textAlign),
        );
        expect([...new Set(lefts)]).toEqual(["left"]);
        expect(await pageOverflow()).toBeLessThanOrEqual(0);
        const cut = await browser.execute(() =>
          [...document.querySelectorAll(".hub-needs, .hub-needs td, .cs-scroll:has(.hub-needs)")]
            .filter(el => el.scrollWidth > el.clientWidth)
            .map(el => el.className),
        );
        expect(cut).toEqual([]);
      } finally {
        await browser.setViewport({ width: 1280, height: 900 });
        await browser.mockRestoreAll();
      }
    });

  it("shows the inbox as its own card, by status, each count opening the inbox filtered to it", async () => {
    await mockHub({ replyOwed: 4 });
    await browser.url("/climbing-logbook");
    const inbox = panelOf("inbox-title");
    await expect(inbox.$("h2")).toHaveText("Inbox");
    await expect(inbox.$(`a[href="${CL_INBOX}?state=new"]`)).toHaveText("2 new");
    await expect(inbox.$(`a[href="${CL_INBOX}?state=open"]`)).toHaveText("3 open");
    await expect(inbox.$(`a[href="${CL_INBOX}?state=reply-owed"]`)).toHaveText("4 reply owed");
    await expect(inbox.$('[data-state="reply-owed"]')).toHaveElementClass("cs-attention");
    await browser.mockRestoreAll();
  });

  it("shows how a part is doing: usage with its line, health, versions and latest release", async () => {
    await mockHub();
    await browser.url("/climbing-logbook");
    const doing = panelOf("part-web-app");
    await doing.waitForExist();
    await expect(doing.$("h2")).toHaveText("Web app");
    await expect(doing.$('[data-metric="visits"] .figure')).toHaveText("420");
    await expect(doing.$(".change")).toHaveText("▲ 40% on previous 30 days");
    await expect(doing).toHaveText(expect.stringContaining("Visits in the last 30 days"));
    await expect(doing.$("svg.sparkline")).toBeExisting();
    await expect(doing.$('a[href="https://analytics.example/site"]')).toHaveAttribute("target", "_blank");
    await expect(doing.$('a[href="/climbing-logbook/usage/downloads"] .figure')).toHaveText("12");
    expect(await doing.$$(".figure-today").map(el => el.getText())).toEqual(["7 so far today", "Up to yesterday"]);
    await expect(doing.$("dt=Usage")).toBeExisting();
    await expect(doing.$("dt=Health").nextElement()).toHaveText("Healthy\nChecked 1 hour ago");
    await expect(doing.$("dt=Production").nextElement()).toHaveText(
      expect.stringMatching(/^v1\.14\.0\s*, in Releases\s+Released 30 days ago$/),
    );
    await expect(doing.$(".beta-version.amber")).toHaveText("v1.15.0");
    await expect(doing.$("dt=Pre-release").nextElement()).toHaveText(
      expect.stringMatching(/^v1\.15\.0\s*, in Releases\s+9 days ahead of production$/),
    );
    await expect(doing.$('a[href="/climbing-logbook/releases/r0"]')).toHaveText("v1.13.0 to production");
    await browser.mockRestoreAll();
  });
});

/** @param {number} statusCode @param {unknown} body */
async function mockApproval(statusCode, body) {
  const mock = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/approve`), { method: "post" });
  await mock.respond(body, { statusCode });
  return mock;
}

describe("releases", () => {
  it("shows a waiting release on Home and in its product's releases", async () => {
    await browser.url("/");
    await expect($('a[href="/releases"]')).not.toBeExisting();
    const title = needsRow("release").$(`a[href="/climbing-logbook/releases/${SHARED_RELEASE}"]`);
    await expect(title).toHaveText("Web app v1.14.0");
    await title.click();
    await expect($("#release-title")).toHaveText("v1.14.0 to production");
    await expect(decide().$("a=Approve in Coraxia")).toBeExisting();
    await expect($(`.environments tr[data-release="${SHARED_RELEASE}"] .next a`)).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("shows what's in each environment, then the history of everything decided", async () => {
    const at = ago => new Date(Date.now() - ago).toISOString();
    const release = (id, state, createdAt, changes = {}) => ({
      id,
      product: "cl",
      repo: "oneloneraven/climbing-logbook",
      ref: `v${id}`,
      sha: "abcdef1234567",
      environment: "production",
      state,
      createdAt,
      ...changes,
    });
    const waiting = release("2.0.0", "pending", at(2 * 3_600_000));
    await browser
      .mock(api("/api/releases?state=active"))
      .then(mock => mock.respond({ releases: [waiting, { ...waiting, id: "elsewhere", product: "deaftly" }] }));
    await browser.mock(api("/api/releases?product=cl")).then(mock =>
      mock.respond({
        releases: [
          waiting,
          release("1.9.1", "approved", at(4 * 86_400_000), { outcome: "live", endedAt: at(3 * 86_400_000) }),
          release("1.9.0", "approved", at(5 * 86_400_000)),
          release("1.8.0", "rejected", at(9 * 86_400_000)),
        ],
      }),
    );
    await browser.url("/climbing-logbook/releases");
    const now = $('section[aria-labelledby="environments-title"]');
    await expect(now.$("h2")).toHaveText("What's in each environment");
    expect(await now.$$("thead th").map(th => th.getText())).toEqual(["Part", "Production", "Next", "Action"]);
    await expect(now.$$("tbody tr")).toBeElementsArrayOfSize(1);
    const web = now.$('tr[data-part="web-app"]');
    await expect(web.$(".next a")).toHaveText("v2.0.0 is waiting to go to production");
    await expect(web.$(".next a")).toHaveAttribute("href", "/climbing-logbook/releases/2.0.0");
    await expect(web.$(".next")).toHaveText(expect.stringContaining("Waiting 2 hours"));
    const history = $('section[aria-labelledby="history-title"]');
    await expect(history.$("h2")).toHaveText("History");
    expect(await history.$$("thead th").map(th => th.getText())).toEqual(["Release", "Repository", "State", "Date"]);
    expect(await history.$$("tbody tr").map(tr => tr.getAttribute("data-id"))).toEqual(["1.9.1", "1.9.0", "1.8.0"]);
    await expect(history.$('tr[data-id="1.9.1"]')).toHaveText(expect.stringContaining("Live"));
    await expect(history.$('tr[data-id="1.9.0"]')).toHaveText(expect.stringContaining("Approved"));
    await expect(history.$('tr[data-id="1.8.0"]')).toHaveText(expect.stringContaining("Rejected"));
    await expect($(".release-detail")).toHaveText(expect.stringContaining("Pick a release from the list"));
    await browser.mockRestoreAll();
  });

  it("says when nothing has gone out yet", async () => {
    await browser.mock(api("/api/releases*")).then(mock => mock.respond({ releases: [] }));
    await browser.url("/climbing-logbook/releases");
    await expect($('section[aria-labelledby="history-title"]')).toHaveText(
      expect.stringContaining("Nothing has gone out yet."),
    );
    await expect($('.environments tr[data-part="web-app"]')).toBeExisting();
    await browser.mockRestoreAll();
  });

  it("shows the open release in panels: its facts, what's going out and the decision", async () => {
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond({
      ...releaseDetail("pending"),
      pulls: [
        { number: 12, title: "Add offline mode", url: "https://github.com/oneloneraven/climbing-logbook/pull/12" },
      ],
      checks: {
        conclusion: "failure",
        url: "https://github.com/oneloneraven/climbing-logbook/actions/runs/4242/job/7",
      },
    });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const facts = $('section[aria-labelledby="release-title"]');
    await expect(facts.$("h2#release-title")).toHaveText("v1.14.0 to production");
    await expect($("#release-title")).toBeFocused();
    await expect(facts.$("dl.cs-kv")).toHaveText(expect.stringContaining("oneloneraven/climbing-logbook"));
    await expect(facts.$("dl.cs-kv")).toHaveText(expect.stringContaining("e2e0000"));
    await expect(facts.$("dl.cs-kv")).toHaveText(expect.stringContaining("Checks failed"));
    await expect(facts.$("dl.cs-kv time")).toHaveAttribute("datetime", "2026-11-28T10:00:00.000Z");
    await expect(facts.$("dl.cs-kv")).not.toHaveText(expect.stringContaining("Redeploy"));
    await expect(facts.$("dl.cs-kv")).not.toHaveText(expect.stringContaining("Reason"));
    await expect(facts.$("a=Open the failed check on GitHub")).toHaveAttribute(
      "href",
      "https://github.com/oneloneraven/climbing-logbook/actions/runs/4242/job/7",
    );
    const pulls = $('section[aria-labelledby="pulls-title"]');
    await expect(pulls.$("h2")).toHaveText("What's going out");
    await expect(pulls.$("tbody tr a")).toHaveText("#12");
    await expect(pulls.$("tbody tr a")).toHaveAttribute(
      "href",
      "https://github.com/oneloneraven/climbing-logbook/pull/12",
    );
    await expect(pulls.$("tbody tr")).toHaveText(expect.stringContaining("Add offline mode"));
    await expect(decide().$("button=Reject")).toHaveElementClass("cs-destructive");
    await browser.mockRestoreAll();
  });

  it("says when no pull requests are going out, and what became of a decided release", async () => {
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(releaseDetail("rejected"));
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect($('section[aria-labelledby="pulls-title"]')).toHaveText(
      expect.stringContaining("No pull requests found since the last release to this environment."),
    );
    await expect($("main")).toHaveText(expect.stringContaining("This release was rejected."));
    await expect(decide()).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("says when an infrastructure approval has no pull requests that change it", async () => {
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    const shown = releaseDetail("rejected");
    await detail.respond({ ...shown, release: { ...shown.release, environment: "infra" } });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect($('section[aria-labelledby="pulls-title"]')).toHaveText(
      expect.stringContaining("No pull requests found that change the infrastructure"),
    );
    await browser.mockRestoreAll();
  });

  it("says when a release redeploys a commit that's already out, and why", async () => {
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond({ ...releaseDetail("pending"), redeploy: true, reason: "Deaftly v1.6.1" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const facts = $('section[aria-labelledby="release-title"] dl.cs-kv');
    await expect(facts).toHaveText(expect.stringContaining("This commit is already released to production."));
    await expect(facts).toHaveText(expect.stringContaining("Deaftly v1.6.1"));
    await expect($('section[aria-labelledby="pulls-title"]')).toHaveText(
      expect.stringContaining("No changes from this repository: this rebuilds v1.14.0."),
    );
    await browser.mockRestoreAll();
  });

  it("at 375px shows the release or the list, with a way back", async () => {
    await browser.setViewport({ width: 375, height: 812 });
    try {
      await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
      await $("#release-title").waitForExist();
      await expect($('section[aria-labelledby="environments-title"]')).not.toBeDisplayed();
      await $("a=Back to releases").click();
      await expect($('section[aria-labelledby="environments-title"]')).toBeDisplayed();
      await expect($("#release-title")).not.toBeExisting();
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("sends the old release links to the release in its product's hub", async () => {
    await browser.url(`/releases/${SHARED_RELEASE}`);
    await expect($("#release-title")).toHaveText("v1.14.0 to production");
    expect(new URL(await browser.getUrl()).pathname).toBe(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await browser.url("/releases");
    await $("h1=Home").waitForExist();
    expect(new URL(await browser.getUrl()).pathname).toBe("/");
  });

  it("asks before rejecting, and shows GitHub's answer when the run no longer waits", async () => {
    await browser
      .mock(api(`/api/releases/${SHARED_RELEASE}/reject`), { method: "post" })
      .then(mock => mock.respond({ error: "release-expired" }, { statusCode: 409 }));
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await decide().$("button=Reject").click();
    await expect($(".confirm")).toHaveText(expect.stringContaining("Reject this release?"));
    await $("button=Keep it waiting").click();
    await expect(decide().$("a=Approve in Coraxia")).toBeExisting();
    await decide().$("button=Reject").click();
    await $("button=Reject release").click();
    await expect($(".error")).toHaveText("GitHub no longer waits on this run: start it again.");
    await browser.mockRestoreAll();
  });

  it("sends a note only with a rejection", async () => {
    const reject = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/reject`), { method: "post" });
    await reject.respond({ release: { id: SHARED_RELEASE, state: "rejected" } });
    await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect($("label[for=release-note]")).toHaveText("Note (optional, sent to GitHub with a rejection)");
    await $("#release-note").setValue("Not today");
    await decide().$("button=Reject").click();
    await $("button=Reject release").click();
    // The mock records the call before it attaches the request body.
    await browser.waitUntil(async () => reject.calls[0]?.postData !== undefined, {
      timeoutMsg: "the reject request never carried a body",
    });
    expect(reject.calls[0].postData).toBe(JSON.stringify({ note: "Not today" }));
    await browser.mockRestoreAll();
  });

  it("a pending release links to Coraxia with its run and attempt", async () => {
    await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const link = decide().$("a=Approve in Coraxia");
    await expect(link).toBeExisting();
    const url = new URL(await link.getAttribute("href"));
    expect(url.pathname).toBe("/approve");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      repo: "oneloneraven/climbing-logbook",
      environment: "production",
      run_id: "4242",
      run_attempt: "1",
      release: SHARED_RELEASE,
    });
    expect(await link.getAttribute("target")).toBeNull();
    await browser.mockRestoreAll();
  });

  it("returning from Coraxia approves the release", async () => {
    const approve = await mockApproval(200, { release: releaseDetail("approved").release });
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(() =>
      approve.calls.length === 0
        ? releaseDetail("pending", "https://coraxia.example.test/approve?x=1")
        : releaseDetail("approved"),
    );
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await browser.waitUntil(async () => approve.calls.length === 1);
    await expect(decide()).not.toBeExisting();
    await expect($("main")).toHaveText(expect.stringContaining("This release was approved."));
    expect(approve.calls).toHaveLength(1);
    await browser.mockRestoreAll();
  });

  it("a release Coraxia hasn't approved stays pending, with no error", async () => {
    const approve = await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await decide().$("a=Approve in Coraxia").waitForExist();
    await browser.waitUntil(async () => approve.calls.length === 1);
    await browser.pause(300);
    await expect($(".error")).not.toBeExisting();
    await expect(decide().$("a=Approve in Coraxia")).toBeExisting();
    expect(approve.calls).toHaveLength(1);
    await browser.mockRestoreAll();
  });

  /** Marks this tab as having left `from` for Coraxia to approve the shared release, then comes back from there. */
  async function comeBackFromCoraxia(from = `/climbing-logbook/releases/${SHARED_RELEASE}`) {
    await browser.url("/settings");
    await browser.execute(
      (id, page) => sessionStorage.setItem("engage.approving", JSON.stringify({ id, from: page, at: Date.now() })),
      SHARED_RELEASE,
      from,
    );
    await browser.url(`/releases/${SHARED_RELEASE}`);
  }

  it("coming back from Coraxia confirms the approval instead of offering to approve again", async () => {
    const approve = await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await comeBackFromCoraxia();
    await browser.waitUntil(async () => approve.calls.length === 1);
    await expect(decide()).toHaveText(expect.stringContaining("Confirming Coraxia's approval…"));
    await expect(decide().$("a=Approve in Coraxia")).not.toBeExisting();
    await expect($(".error")).toHaveText(
      "Coraxia hasn't recorded an approval for this release yet. If you approved it, check again in a moment; if not, approve it in Coraxia.",
      { wait: 10_000 },
    );
    expect(approve.calls).toHaveLength(3);
    await expect(decide().$("a=Approve in Coraxia")).toBeExisting();
    await expect($(".release-detail").$("button*=Check again")).toBeExisting();
    await browser.mockRestoreAll();
  });

  it("coming back from Coraxia shows approved once the approval arrives", async () => {
    const approve = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/approve`), { method: "post" });
    await approve.respond(
      () =>
        approve.calls.length < 2
          ? { error: "release-not-approved-in-coraxia" }
          : { release: releaseDetail("approved").release },
      { statusCode: () => (approve.calls.length < 2 ? 409 : 200) },
    );
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(
      () =>
        approve.calls.length < 2
          ? releaseDetail("pending", "https://coraxia.example.test/approve?x=1")
          : releaseDetail("approved"),
      { statusCode: 200 },
    );
    await comeBackFromCoraxia();
    await expect($("main")).toHaveText(expect.stringContaining("This release was approved."), { wait: 10_000 });
    await expect(decide()).not.toBeExisting();
    await expect($(".error")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("clicking Approve in Coraxia remembers that this tab is approving", async () => {
    await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const link = decide().$("a=Approve in Coraxia");
    await link.waitForExist();
    await browser.execute(
      el => {
        el.addEventListener("click", event => event.preventDefault());
      },
      await link,
    );
    await link.click();
    const stored = JSON.parse(await browser.execute(() => sessionStorage.getItem("engage.approving")));
    expect(stored).toMatchObject({ id: SHARED_RELEASE, from: `/climbing-logbook/releases/${SHARED_RELEASE}` });
    await browser.execute(() => sessionStorage.removeItem("engage.approving"));
    await browser.mockRestoreAll();
  });

  const pathNow = async () => new URL(await browser.getUrl()).pathname;
  const shared = (changes = {}) => ({
    ...releaseDetail("pending").release,
    createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    approveUrl: "https://coraxia.example.test/approve?x=1",
    ...changes,
  });
  const approvedNow = (changes = {}) =>
    shared({ state: "approved", decidedAt: new Date().toISOString(), approveUrl: null, ...changes });

  for (const [name, from] of [
    ["Home", "/"],
    ["a product's overview", "/climbing-logbook"],
    ["Releases", "/climbing-logbook/releases"],
  ])
    it(`coming back from Coraxia returns to ${name} and finishes the approval in the release's row`, async () => {
      const { counts } = hubMocks();
      const approve = await mockApproval(200, { release: approvedNow() });
      await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
      await browser.mock(api("/api/items*")).then(mock => mock.respond({ items: [], next: null }));
      await browser
        .mock(api("/api/releases?*"))
        .then(mock => mock.respond(() => ({ releases: [approve.calls.length ? approvedNow() : shared()] })));
      await browser
        .mock(api(`/api/releases/${SHARED_RELEASE}/progress`))
        .then(mock => mock.respond({ release: approvedNow(), step: "deploying" }));
      await comeBackFromCoraxia(from);
      const going = $(`main [data-release="${SHARED_RELEASE}"]`);
      await expect(going).toHaveText(expect.stringContaining("Deploying"));
      expect(await pathNow()).toBe(from);
      expect(approve.calls).toHaveLength(1);
      expect(await browser.execute(() => sessionStorage.getItem("engage.approving"))).toBeNull();
      await browser.mockRestoreAll();
    });

  for (const [name, from] of [
    ["nothing remembered", null],
    ["a page that isn't Engage's", "https://elsewhere.example/"],
    ["a page that only looks like a path", "//elsewhere.example/"],
  ])
    it(`coming back from Coraxia with ${name} opens the release`, async () => {
      await mockApproval(409, { error: "release-not-approved-in-coraxia" });
      if (from) await comeBackFromCoraxia(from);
      else await browser.url(`/releases/${SHARED_RELEASE}`);
      await expect($("#release-title")).toHaveText("v1.14.0 to production");
      expect(await pathNow()).toBe(`/climbing-logbook/releases/${SHARED_RELEASE}`);
      await browser.mockRestoreAll();
    });

  it("says in the row on Home when the approval hasn't arrived, with Check again", async () => {
    await mockHome({ counts: hubMocks().counts, releases: { releases: [shared()] } });
    const approve = await mockApproval(409, { error: "release-not-approved-in-coraxia" });
    await comeBackFromCoraxia("/");
    const release = needsRow("release");
    await expect(release).toHaveText(expect.stringContaining("Confirming approval"));
    await expect(release).toHaveText(expect.stringContaining("Coraxia hasn't recorded an approval"), { wait: 10_000 });
    await expect(release.$("a*=Approve")).toBeExisting();
    expect(approve.calls).toHaveLength(3);
    await release.$("button*=Check again").click();
    await browser.waitUntil(async () => approve.calls.length === 4);
    await browser.mockRestoreAll();
  });

  it("follows a release on Home until it's live, saying each step once and leaving the focus alone", async () => {
    let step = "approved";
    const release = () => approvedNow(step === "live" && { outcome: "live", endedAt: new Date().toISOString() });
    await mockHome({
      counts: hubMocks({ releasesWaiting: 0 }).counts,
      releases: () => ({ releases: step === "live" ? [] : [release()] }),
    });
    const progress = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/progress`));
    await progress.respond(() => ({ release: release(), step }));
    await browser.url("/");
    const row = needsRow("release");
    await expect(section("fledglings").$("h2")).toHaveText("A fledgling is on the wing.");
    await expect(row.$(".steps .done")).toHaveText(expect.stringContaining("Approved"));
    await expect(row.$(".steps .now")).not.toBeExisting();
    await browser.execute(() => /** @type {HTMLElement} */ (document.querySelector(".cs-brand")).focus());
    step = "deploying";
    await expect(row.$(".steps .now")).toHaveText(expect.stringContaining("Deploying"), { wait: 10_000 });
    await expect($("#release-progress")).toHaveText("v1.14.0: Deploying");
    step = "live";
    await expect(section("fledglings").$("h2")).toHaveText("A fledgling has flown.", { wait: 10_000 });
    await expect($("#release-progress")).toHaveText("v1.14.0: Live");
    await expect($(".cs-brand")).toBeFocused();
    const asked = progress.calls.length;
    await browser.pause(6000);
    expect(progress.calls.length).toBe(asked);
    await expect(row).toBeExisting();
    await browser.mockRestoreAll();
  });

  it("puts a failed release on fire on Home, and in its product's Needs you until it's dismissed", async () => {
    let dismissed = false;
    const failed = approvedNow({ outcome: "failed", endedAt: new Date().toISOString() });
    await mockHome({
      counts: hubMocks({ releasesWaiting: 0, releasesFailed: 1 }).counts,
      releases: () => ({ releases: dismissed ? [] : [failed] }),
    });
    const dismiss = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/dismiss`), { method: "post" });
    await dismiss.respond(
      () => {
        dismissed = true;
        return { ok: true };
      },
      { statusCode: 200, fetchResponse: false },
    );
    await browser.url("/");
    await expect(section("fires").$('li[data-kind="release"]')).toHaveText(expect.stringContaining("Failed"));
    await expect(section("fledglings")).not.toBeExisting();
    await browser.url("/climbing-logbook");
    const row = hubRow("release");
    await expect(row.$(".what a")).toHaveText("v1.14.0 failed on its way to production");
    await expect(row.$("a*=Open the run on GitHub")).toHaveAttribute("href", failed.runUrl);
    await expect(row.$("a*=Approve")).not.toBeExisting();
    await row.$("button*=Dismiss").click();
    await expect($('tr[data-kind="release"]')).not.toBeExisting();
    expect(dismiss.calls).toHaveLength(1);
    await browser.mockRestoreAll();
  });

  it("says when Coraxia can't confirm, and Check again asks once more without looping", async () => {
    const approve = await mockApproval(502, { error: "coraxia-unavailable" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect($(".error")).toHaveText("Couldn't confirm the approval with Coraxia just now");
    await browser.pause(300);
    expect(approve.calls).toHaveLength(1);
    await $(".release-detail").$("button*=Check again").click();
    await browser.waitUntil(async () => approve.calls.length === 2);
    await browser.pause(300);
    expect(approve.calls).toHaveLength(2);
    await expect($(".error")).toHaveText("Couldn't confirm the approval with Coraxia just now");
    await browser.mockRestoreAll();
  });

  it("says when Coraxia approved a different commit", async () => {
    await mockApproval(409, { error: "release-approval-mismatch" });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect($(".error")).toHaveText(
      "Coraxia's approval is for a different commit: approve this release there again",
    );
    await expect($(".release-detail").$("button*=Check again")).toBeExisting();
    await browser.mockRestoreAll();
  });

  it("tells the owner to re-run a release recorded before approvals moved to Coraxia", async () => {
    const approve = await mockApproval(409, { error: "release-attempt-unknown" });
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(releaseDetail("pending"));
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect(decide()).toHaveText(
      expect.stringContaining(
        "This release was recorded before approvals moved to Coraxia: re-run the job to approve it.",
      ),
    );
    await expect(decide().$("a=Approve in Coraxia")).not.toExist();
    await browser.pause(300);
    expect(approve.calls).toHaveLength(0);
    await browser.mockRestoreAll();
  });
});

describe("health and usage", () => {
  it("lists each monitor with its status", async () => {
    await browser.url("/climbing-logbook/health");
    await expect($("#monitors-title")).toHaveText("Monitors");
    const monitor = $('table.monitors tr[data-status="up"]');
    await expect(monitor.$(".monitor-name")).toHaveText("Climbing Logbook app");
    await expect(monitor.$(".monitor-status")).toHaveText("Up");
    await expect(monitor.$(".monitor-status .cs-dot")).not.toHaveElementClass("cs-dot-danger");
    await expect(monitor.$("a*=Open in Better Stack")).toHaveAttribute("href", "https://uptime.example/monitors/101");
  });

  it("says why a product isn't healthy and when it was checked, with each monitor's state", async () => {
    await browser.mock(api("/api/products/climbing-logbook")).then(mock =>
      mock.respond({
        slug: "cl",
        health: {
          status: "failing",
          reason: "Climbing Logbook app is down",
          link: "https://uptime.example/monitors/1",
          checkedAt: "2026-11-28T10:00:00.000Z",
          monitors: [
            { name: "App", url: "https://uptime.example/monitors/1", status: "down" },
            { name: "API", url: "https://uptime.example/monitors/2", status: "incident" },
            { name: "Docs", url: "https://uptime.example/monitors/3", status: "paused" },
          ],
        },
        usage: [],
        requests: [],
        gated: [],
      }),
    );
    await browser.url("/climbing-logbook/health");
    const summary = $('[aria-labelledby="status-title"]');
    await expect(summary).toHaveText(expect.stringContaining("Climbing Logbook app is down"));
    await expect(summary.$("time")).toHaveAttribute("datetime", "2026-11-28T10:00:00.000Z");
    await expect($('.monitors tr[data-status="down"] .cs-dot')).toHaveElementClass("cs-dot-danger");
    await expect($('.monitors tr[data-status="incident"] .cs-dot')).toHaveElementClass("cs-dot-attention");
    await expect($('.monitors tr[data-status="incident"] .monitor-status')).toHaveText("Open incident");
    await expect($('.monitors tr[data-status="paused"] .cs-dot')).toHaveElementClass("cs-dot-muted");
    await expect($('[aria-labelledby="requests-title"]')).toHaveText(
      expect.stringContaining("Server errors and response times aren't measured for this product yet."),
    );
    await expect($(".health-dashboard")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("shows each Worker's requests, availability, server errors and p95 with their lines", async () => {
    await browser.mock(api("/api/products/climbing-logbook")).then(mock =>
      mock.respond(
        {
          slug: "cl",
          health: { status: "healthy", reason: null, link: null, checkedAt: null, monitors: [] },
          usage: [],
          requests: [
            {
              dataset: "engage_requests",
              name: "Engage",
              users: {
                requests: 40,
                availability: 0.975,
                errorRate: 0.025,
                p95Ms: 210,
                p95Day: "2026-12-10",
                series: [
                  { day: "2026-12-10", requests: 40, errorRate: 0.025, p95Ms: 210 },
                  { day: "2026-12-11", requests: 0, errorRate: null, p95Ms: null },
                ],
              },
              requests: 1530,
              availability: 0.9987,
              errorRate: 0.0013,
              p95Ms: 181.4,
              p95Day: "2026-12-11",
              series: [
                { day: "2026-12-10", requests: 500, errorRate: 0, p95Ms: 120 },
                { day: "2026-12-11", requests: 1030, errorRate: 0.002, p95Ms: 181.4 },
              ],
            },
            {
              dataset: "guardian_requests",
              name: "Guardian",
              users: null,
              requests: null,
              availability: null,
              errorRate: null,
              p95Ms: null,
              p95Day: null,
              series: [],
            },
          ],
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
        },
        { statusCode: 200 },
      ),
    );
    await browser.url("/climbing-logbook/health");
    const engage = $('[aria-labelledby="requests-0-title"]');
    await expect(engage.$("h2")).toHaveText("All traffic: Engage");
    const users = $('[aria-labelledby="users-0-title"]');
    await expect(users.$("h2")).toHaveText("Signed-in users: Engage");
    expect(await users.$$(".cs-stat-value").map(el => el.getText())).toEqual(["40", "97.5%", "2.5%", "210 ms"]);
    await expect(users.$$("a.figure-link")).toBeElementsArrayOfSize(0);
    await expect($('[aria-labelledby="users-1-title"]')).not.toBeExisting();
    const values = await engage.$$(".cs-stat-value").map(el => el.getText());
    expect(values).toEqual(["1,530", "99.87%", "0.13%", "181 ms"]);
    expect(await engage.$$("a.figure-link").map(el => el.getAttribute("href"))).toEqual([
      "https://dash.example/countries",
      "https://dash.example/errors",
      "https://dash.example/errors",
      "https://dash.example/latency",
    ]);
    const cells = metric => $$(`tr[data-metric="${metric}"] td`).map(cell => cell.getText());
    expect(await cells("requests")).toEqual(["2%", "32.6 thousand", "195 thousand", "10 million"]);
    expect(await cells("cpu-ms")).toEqual(["6%", "126 s", "1,711 s", "30,000 s"]);
    expect(await cells("storage-bytes")).toEqual(["Under 1%", "0.459 MB", "8.88 MB", "5 GB"]);
    await expect($(".health-dashboard a")).toHaveAttribute("href", "https://dash.example/dashboard");
    await expect(engage.$$("svg.sparkline")).toBeElementsArrayOfSize(4);
    await expect(engage).toHaveText(expect.stringContaining("On 11 Dec"));
    await expect($('[aria-labelledby="requests-1-title"]')).toHaveText(
      expect.stringContaining("No requests recorded in the last 30 days."),
    );
    await expect($('[aria-labelledby="monitors-title"]')).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("shows each usage figure as a card with its 90-day line", async () => {
    await browser.url("/climbing-logbook/usage");
    const card = $(".usage .cs-stat");
    await expect(card.$(".cs-stat-label")).toHaveText("Website visits in the last 30 days, a rough estimate");
    await expect(card.$(".cs-stat-value")).toHaveText("420");
    await expect(card.$(".figure-today")).toHaveText("7 so far today");
    await expect(card.$(".change")).toHaveText("▲ 40% on previous 30 days");
    await expect(card.$("svg.sparkline")).toBeExisting();
    await expect(card).toHaveText(expect.stringContaining("The line shows each day of the last 90."));
  });

  it("opens a figure's breakdown from its card, a table per dimension, and goes back to all usage", async () => {
    const figure = (metric, label, extra) => ({
      metric,
      label,
      value: 86,
      series: [{ day: "2026-12-11", value: 1 }],
      change: null,
      link: null,
      breakdown: false,
      primary: true,
      ...extra,
    });
    await browser.mock(api("/api/products/climbing-logbook")).then(mock =>
      mock.respond({
        slug: "cl",
        health: { status: "unmonitored", reason: null, link: null, checkedAt: null, monitors: [] },
        usage: [
          figure("site-downloads", "Downloads from deaftly.com", { breakdown: true }),
          figure("visits", "Website visits", { link: "https://analytics.example/deaftly", primary: false }),
        ],
        requests: [],
        gated: [],
      }),
    );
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
    await browser.url("/climbing-logbook/usage");
    const visits = $('.usage [data-metric="visits"] a.figure-link');
    await expect(visits).toHaveAttribute("href", "https://analytics.example/deaftly");
    await expect(visits).toHaveAttribute("target", "_blank");
    await $('.usage [data-metric="site-downloads"] a.figure-link').click();
    await expect($(".breakdown-title")).toHaveText("Downloads from deaftly.com");
    expect(new URL(await browser.getUrl()).pathname).toBe("/climbing-logbook/usage/site-downloads");
    await expect($(".breakdown-span")).toHaveText("The last 30 days");
    const cameFrom = $('[aria-labelledby="breakdown-0"]');
    await expect(cameFrom.$("h2")).toHaveText("Came from");
    await expect(cameFrom.$("tbody tr:first-child")).toHaveText("/whats-new/ 30");
    await expect(cameFrom.$("tbody tr:nth-child(2)")).toHaveText("Not known 4");
    await expect($('[aria-labelledby="breakdown-1"] tbody')).toHaveText("None in this period.");
    await $("a=All usage").click();
    await expect($('.usage [data-metric="site-downloads"]')).toBeExisting();
    await browser.mockRestoreAll();
  });

  it("says why a breakdown couldn't be read, with the way back", async () => {
    await browser
      .mock(api("/api/products/climbing-logbook/usage/downloads"))
      .then(mock => mock.respond({ error: "source-unavailable" }, { statusCode: 502 }));
    await browser.url("/climbing-logbook/usage/downloads");
    await expect($(".signal-page")).toHaveText(
      expect.stringContaining("Couldn't read these figures from their source"),
    );
    await expect($("a=All usage")).toHaveAttribute("href", "/climbing-logbook/usage");
    await browser.mockRestoreAll();
  });

  it("says when a usage figure has no data yet, with no line", async () => {
    await browser.mock(api("/api/products/climbing-logbook")).then(mock =>
      mock.respond({
        slug: "cl",
        health: { status: "unmonitored", reason: null, link: null, checkedAt: null, monitors: [] },
        usage: [{ label: "Visits", value: null, series: [], change: null }],
        requests: [],
        gated: [],
      }),
    );
    await browser.url("/climbing-logbook/usage");
    await expect($(".usage .cs-stat-value")).toHaveText("No data yet");
    await expect($(".usage svg.sparkline")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("shows Releases and Health for a product with nothing set up, saying how to turn them on", async () => {
    await browser.mock(api("/api/products/deaftly")).then(mock =>
      mock.respond({
        slug: "deaftly",
        health: { status: "unmonitored", reason: null, link: null, checkedAt: null, monitors: [] },
        usage: [],
        requests: [],
        gated: [],
      }),
    );
    await browser.mock(api("/api/releases*")).then(mock => mock.respond({ releases: [] }));
    for (const [page, text] of [
      ["releases", "No repositories are gated yet."],
      ["health", "No monitors yet."],
    ]) {
      await browser.url(`/deaftly/${page}`);
      await expect($(".setup-state")).toHaveText(expect.stringContaining(text));
      await expect($(".setup-state a")).toHaveAttribute(
        "href",
        expect.stringContaining("/oneloneraven-vault/blob/main/engage/runbooks/"),
      );
    }
    await browser.mockRestoreAll();
  });
});

describe("repositories", () => {
  const GUARDIAN = "http://127.0.0.1:4177";
  const exception = check => `/?open=exception&target=climbing-logbook&check=${check}`;
  const passes = { status: "pass", reason: "", link: null, fix: null, exceptionPath: null };
  const repositoryOf = (name, product, cells, rest = {}) => ({
    repo: `oneloneraven/${name}`,
    name,
    url: `https://github.com/oneloneraven/${name}`,
    product,
    checkedAt: "2026-11-26T03:20:00.000Z",
    stale: false,
    failing: Object.values(cells).filter(cell => cell.status === "fail").length,
    cells,
    ...rest,
  });
  const LONG_NAME = "a-repository-with-a-name-that-keeps-going-well-past-the-column";
  const RESULTS = {
    connected: true,
    standard: "v1.18.0",
    refreshedAt: "2026-11-26T03:20:00.000Z",
    stale: false,
    lastError: null,
    checks: [
      { id: "ruleset", title: "Default branch ruleset" },
      { id: "labels", title: "Labels" },
      { id: "record", title: "Accepted record" },
    ],
    repositories: [
      repositoryOf("climbing-logbook", "cl", {
        ruleset: {
          status: "unknown",
          reason: "GitHub didn't answer",
          link: null,
          fix: null,
          exceptionPath: exception("ruleset"),
        },
        labels: {
          status: "fail",
          reason: "`e2e` is missing",
          link: "https://github.com/oneloneraven/climbing-logbook/labels",
          fix: { kind: "github", path: "/?open=result&target=climbing-logbook&check=labels" },
          exceptionPath: exception("labels"),
        },
        record: {
          status: "fail",
          reason: "A secret isn't in the record you accepted",
          link: null,
          fix: { kind: "accept-record", path: "/?open=record&target=climbing-logbook" },
          exceptionPath: exception("record"),
        },
      }),
      repositoryOf("climbing-logbook-site", "cl", { ruleset: passes, labels: passes, record: passes }),
      repositoryOf(
        LONG_NAME,
        null,
        {
          ruleset: passes,
          labels: { ...passes, status: "unknown", reason: "Not checked yet" },
          record: { ...passes, status: "n/a", reason: "Doesn't apply" },
        },
        { stale: true, checkedAt: "2026-11-24T03:20:00.000Z" },
      ),
      repositoryOf(
        "Organisation",
        null,
        {
          ruleset: passes,
          labels: passes,
          record: {
            status: "fail",
            reason: "App `a-new-app` is installed",
            link: null,
            fix: { kind: "allow-app", path: "/?open=apps&app=a-new-app" },
            exceptionPath: null,
          },
        },
        { repo: "organisation", url: null },
      ),
    ],
  };
  const repository = id => $(`.repository[id="${id}"]`);
  const mockResults = () => browser.mock(api("/api/repositories")).then(mock => mock.respond(RESULTS));

  it("lists a product's failing checks by repository, then unknown ones, then what passes", async () => {
    await mockResults();
    await browser.url("/climbing-logbook/repositories");
    const failing = repository("oneloneraven/climbing-logbook");
    await expect(failing.$("h2")).toHaveText("climbing-logbook");
    await expect(failing.$(".cs-panel-meta")).toHaveText("2 checks failing");
    expect(await failing.$$("li h3").map(el => el.getText())).toEqual([
      "Labels: Fail",
      "Accepted record: Fail",
      "Default branch ruleset: Unknown",
    ]);
    await expect(failing.$('[data-check="labels"] code')).toHaveText("e2e");
    await expect($$(".repository")).toBeElementsArrayOfSize(1);
    await expect($$(".passing li")).toBeElementsArrayOfSize(1);
    await expect($(".passing li")).toHaveText("climbing-logbook-site");
    await expect($(".run-line")).toHaveText(expect.stringContaining("against standard v1.18.0."));
  });

  it("sends every failure to Guardian, never to GitHub, with the button named for the fix", async () => {
    await mockResults();
    await browser.url("/climbing-logbook/repositories");
    const failing = repository("oneloneraven/climbing-logbook");
    const record = failing.$('[data-check="record"]');
    await expect(record.$("a*=Review and accept")).toHaveAttribute(
      "href",
      `${GUARDIAN}/?open=record&target=climbing-logbook`,
    );
    await expect(record.$("a*=Add exception")).toHaveAttribute("href", `${GUARDIAN}${exception("record")}`);
    await expect(failing.$('[data-check="labels"]').$("a*=Open in Guardian")).toHaveAttribute(
      "href",
      `${GUARDIAN}/?open=result&target=climbing-logbook&check=labels`,
    );
    await expect(failing.$('[data-check="ruleset"]').$("a*=Open in Guardian")).toHaveAttribute("href", `${GUARDIAN}/`);
    await expect(failing.$('.failing-checks a[href*="github.com"]')).not.toBeExisting();
    await browser.url("/other-repositories");
    await expect(repository("organisation").$("a*=Allow the app")).toHaveAttribute(
      "href",
      `${GUARDIAN}/?open=apps&app=a-new-app`,
    );
  });

  it("puts what no product owns under Other repositories, and says when one was last checked", async () => {
    await mockResults();
    await browser.url("/other-repositories");
    await expect($("h1.cs-title")).toHaveText("Other repositories");
    await repository("organisation").waitForExist();
    expect(await $$(".repository h2").map(el => el.getText())).toEqual(["Organisation", LONG_NAME]);
    const unsure = repository(`oneloneraven/${LONG_NAME}`);
    await expect(unsure).toHaveText(expect.stringContaining("Last checked"));
    await expect(unsure.$(".cs-panel-meta")).toHaveText("Nothing failing, but not all known");
  });

  it("doesn't scroll sideways on a phone", async () => {
    for (const width of [360, 375]) {
      await browser.setViewport({ width, height: 800 });
      await mockResults();
      for (const path of ["/climbing-logbook/repositories", "/other-repositories"]) {
        await browser.url(path);
        await $(".run-line").waitForExist();
        expect(await pageOverflow()).toBeLessThanOrEqual(0);
      }
    }
    await browser.setViewport({ width: 1280, height: 900 });
  });

  it("shows real results on a product's page", async () => {
    await browser.url("/core/repositories");
    await expect($(".passing li")).toHaveText("engage");
  });

  it("puts failing repositories on fire on Home, and in their product's Needs you with what fixes them", async () => {
    const record = failedCheck(
      "record",
      "Accepted record",
      "`PLAY_KEY` isn't in the record you accepted",
      { kind: "accept-record", path: "/?open=record&target=climbing-logbook" },
      exception("record"),
    );
    await browser.mock(api("/api/counts")).then(mock =>
      mock.respond({
        new: 0,
        open: 0,
        replyOwed: 0,
        releasesWaiting: 0,
        links: { guardian: GUARDIAN },
        guardianConnected: true,
        repositoriesFailing: 2,
        noProductRepositoriesFailing: [
          { repo: "oneloneraven/engage", name: "engage", failing: 2, stale: false, checks: TWO_CHECKS },
        ],
        byProduct: {
          cl: {
            name: "Climbing Logbook",
            route: "climbing-logbook",
            new: 0,
            open: 0,
            replyOwed: 0,
            hasRepositories: true,
            repositoriesFailing: [
              {
                repo: "oneloneraven/climbing-logbook",
                name: "climbing-logbook",
                failing: 1,
                stale: false,
                checks: [record],
              },
            ],
          },
        },
      }),
    );
    await browser.mock(api("/api/items*")).then(mock => mock.respond({ items: [], next: null }));
    await browser.mock(api("/api/releases*")).then(mock => mock.respond({ releases: [] }));
    await browser.url("/");
    const page = "/climbing-logbook/repositories#oneloneraven/climbing-logbook";
    const onHome = product => $(`.summary li[data-kind="repository"][data-product="${product}"]`);
    await expect(onHome("cl").$("a")).toHaveText("climbing-logbook has 1 check failing");
    await expect(onHome("cl").$("a")).toHaveAttribute("href", page);
    await expect(onHome("repositories").$("a")).toHaveText("engage has 2 checks failing");
    await expect(onHome("repositories").$("a")).toHaveAttribute("href", "/other-repositories#oneloneraven/engage");
    await browser.url("/climbing-logbook");
    const owned = $('tr[data-kind="repository"][data-product="cl"]');
    await expect(owned.$(".what a")).toHaveText("climbing-logbook has 1 check failing");
    await expect(owned.$(".what a")).toHaveAttribute("href", page);
    await expect(owned).toHaveText(
      expect.stringContaining("Accepted record: PLAY_KEY isn't in the record you accepted"),
    );
    await expect(owned.$("a*=Review and accept")).toHaveAttribute(
      "href",
      `${GUARDIAN}/?open=record&target=climbing-logbook`,
    );
    await expect(owned.$("a*=Add exception")).toHaveAttribute("href", `${GUARDIAN}${exception("record")}`);
    await browser.url("/repositories");
    await browser.waitUntil(async () => (await browser.getUrl()).endsWith("/climbing-logbook/repositories"));
  });

  it("gives each unrecognised app a row of its own, apart from the repository's other failures", async () => {
    const app = name => ({
      id: `org-apps:${name}`,
      title: `Installed apps (${name})`,
      reason: `App \`${name}\` is installed`,
      fix: { kind: "allow-app", path: `/?open=apps&app=${name}` },
      exceptionPath: null,
    });
    const other = { id: "labels", title: "Labels", reason: "Missing", fix: null, exceptionPath: null };
    await browser.mock(api("/api/counts")).then(mock =>
      mock.respond({
        new: 0,
        open: 0,
        replyOwed: 0,
        releasesWaiting: 0,
        links: { guardian: GUARDIAN },
        guardianConnected: true,
        repositoriesFailing: 1,
        noProductRepositoriesFailing: [
          {
            repo: "organisation",
            name: "Organisation",
            failing: 3,
            stale: false,
            checks: [app("first-app"), other, app("second-app")],
          },
        ],
        byProduct: {},
      }),
    );
    await browser.mock(api("/api/items*")).then(mock => mock.respond({ items: [], next: null }));
    await browser.mock(api("/api/releases*")).then(mock => mock.respond({ releases: [] }));
    await browser.url("/");
    const rows = $$('.summary li[data-kind="repository"]');
    await expect(rows).toBeElementsArrayOfSize(3);
    await expect(rows[0].$(".muted")).toHaveText("Labels: Missing");
    for (const [index, name] of [
      [1, "first-app"],
      [2, "second-app"],
    ]) {
      await expect(rows[index].$("a")).toHaveText("Organisation has 1 check failing");
      await expect(rows[index].$(".muted")).toHaveText(`Installed apps (${name}): App ${name} is installed`);
      await expect(rows[index].$("a")).toHaveAttribute("href", "/other-repositories#organisation");
    }
  });

  it("sends the old Repositories address to Other repositories when no product has a failure", async () => {
    await browser.url("/repositories");
    await expect($("h1.cs-title")).toHaveText("Other repositories");
  });

  it("lists no repository when none is failing", async () => {
    await browser.url("/");
    await $(".summary").waitForExist();
    await expect(needsRow("repository")).not.toBeExisting();
  });

  it("says Guardian isn't connected rather than showing an error", async () => {
    await browser.mock(api("/api/repositories")).then(mock =>
      mock.respond({
        connected: false,
        standard: null,
        refreshedAt: null,
        stale: false,
        lastError: null,
        checks: [],
        repositories: [],
      }),
    );
    await browser.mock(api("/api/counts")).then(mock =>
      mock.respond({
        new: 0,
        open: 0,
        replyOwed: 0,
        releasesWaiting: 0,
        guardianConnected: false,
        repositoriesFailing: 0,
        noProductRepositoriesFailing: [],
        byProduct: { cl: { name: "Climbing Logbook", route: "climbing-logbook", new: 0, open: 0, replyOwed: 0 } },
      }),
    );
    await browser.url("/other-repositories");
    await expect($(".run-line")).toHaveText("Guardian isn't connected yet, so there are no results to show.");
    await browser.mockRestoreAll();
  });

  it("says when Guardian couldn't be read, with the last results still shown", async () => {
    await browser
      .mock(api("/api/repositories"))
      .then(mock =>
        mock.respond({ ...RESULTS, stale: true, lastError: { at: "2026-11-26T04:20:00.000Z", error: "guardian-403" } }),
      );
    await browser.url("/climbing-logbook/repositories");
    await expect($(".run-line")).toHaveText(expect.stringContaining("over 30 minutes ago"));
    await expect($(".run-line")).toHaveText(expect.stringContaining("Guardian refused Engage's service token."));
    await expect(repository("oneloneraven/climbing-logbook")).toBeExisting();
    await browser.mockRestoreAll();
  });
});

describe("product admin links", () => {
  it("links a report to the reported user and climb in the product's own admin, and other items to nothing", async () => {
    const { noEmail, hostile } = ids();
    await browser.url(`${CL_INBOX}/${noEmail}`);
    const user = $('.product-admin a[href="https://admin.climbinglogbook.com/users?q=alex_c"]');
    await expect(user).toHaveAttribute("target", "_blank");
    await expect(user).toHaveText(expect.stringContaining("Open this user in Climbing Logbook admin"));
    const climb = $('.product-admin a[href="https://admin.climbinglogbook.com/entries/e-42"]');
    await expect(climb).toHaveText(expect.stringContaining("Open this climb in Climbing Logbook admin"));
    await browser.url(`${CL_INBOX}/${hostile}`);
    await $(".item-header .cs-title").waitForExist();
    await expect($(".product-admin a")).not.toBeExisting();
  });
});

describe("product pages", () => {
  it("adds Climbing Logbook's Climbs after the pages every product can have, split by status and discipline", async () => {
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
    await expect($(".climbs-total .cs-stat-value")).toHaveText("200");
    await expect($(".climbs-total .cs-stat-note")).toHaveText("Climbs logged, not counting internal accounts");
    await $("#nav-toggle-cl").click();
    const pages = await $$("#nav-pages-cl .cs-nav-text").map(el => el.getText());
    expect(pages).toEqual(["Overview", "Inbox", "Releases", "Health", "Usage", "Climbs", "Repositories"]);
    await expect($('nav a[href="/climbing-logbook/climbs"]')).toHaveAttribute("aria-current", "page");
    await expect($("h2#climbs-status")).toHaveText("By status");
    const rows = async id =>
      (await $$(`[aria-labelledby="${id}"] tbody tr`).map(tr => tr.getText())).map(text => text.replace(/\s+/g, " "));
    expect(await rows("climbs-status")).toEqual(["Send / Redpoint 150 75%", "Flash / Onsight 50 25%"]);
    expect(await rows("climbs-discipline")).toEqual(["Boulder 200 100%"]);
    await expect($("a=Open Usage in Climbing Logbook's admin")).toHaveAttribute(
      "href",
      "https://admin.climbinglogbook.com/usage",
    );
    await browser.mockRestoreAll();
  });

  it("says how to turn the Climbs page on when Engage can't read Climbing Logbook yet", async () => {
    await browser.url("/climbing-logbook/climbs");
    await expect($(".setup-state")).toHaveText(
      expect.stringContaining("Engage can't read Climbing Logbook's usage yet."),
    );
  });

  it("doesn't give other products Climbing Logbook's pages", async () => {
    await browser.url("/deaftly/climbs");
    await expect($("h1.cs-title")).toHaveText("Not found");
  });

  const TESTERS = "/api/products/deaftly/testers";
  const person = (id, extra = {}) => ({
    id,
    googleEmail: `${id}@example.com`,
    contactEmail: null,
    confirmedAt: "2026-12-20T10:00:00.000Z",
    addedAt: null,
    ...extra,
  });
  const NOBODY = { toAdd: [], toTakeOff: [], testers: [], unconfirmed: 0 };
  // Without fetchResponse: false a mocked request still reaches the server, and changes what the other browser reads.
  const HERE = { fetchResponse: false };
  const panelRows = id => $(`section[aria-labelledby="${id}"]`).$$("tbody tr");

  it("lists who to add, who to take off, who is testing and how many haven't confirmed", async () => {
    await browser.url("/deaftly/testers");
    await expect(panelRows("to-add-title")).toBeElementsArrayOfSize(2);
    await expect(panelRows("to-take-off-title")).toBeElementsArrayOfSize(1);
    const testers = await panelRows("testers-title").map(row => row.getText());
    expect(testers[0]).toContain("tester.one@example.com tester.one@example.com");
    expect(testers[1]).toContain("tester.two@example.com two@example.org");
    await expect($(".signal-page")).toHaveText(expect.stringContaining("1 sign-up hasn't been confirmed yet."));
    await expect($('nav a[href="/deaftly/testers"]')).toHaveAttribute("aria-current", "page");
  });

  it("invites the people shown when you press Added, and says so", async () => {
    const list = await browser.mock(api(TESTERS));
    await list.respond({ ...NOBODY, toAdd: [person("a"), person("b")] }, HERE);
    const added = await browser.mock(api(`${TESTERS}/added`));
    await added.respond({ invited: 1, failed: 1 }, HERE);
    await browser.url("/deaftly/testers");
    await $("button=Added").click();
    const status = $('.status [role="status"]');
    await expect(status).toHaveText("Invited 1 tester. 1 email couldn't be sent: press Added to try again.");
    await expect(status).toBeFocused();
    expect(added.calls).toHaveLength(1);
    await browser.mockRestoreAll();
  });

  it("clears the people who left once you press Taken off", async () => {
    const list = await browser.mock(api(TESTERS));
    await list.respond({ ...NOBODY, toTakeOff: [{ id: "a", googleEmail: "a@example.com" }] }, HERE);
    await browser.mock(api(`${TESTERS}/taken-off`)).then(mock => mock.respond({ ok: true }, HERE));
    await browser.url("/deaftly/testers");
    await $("button=Taken off").waitForExist();
    await list.respond(NOBODY, HERE);
    await $("button=Taken off").click();
    await expect($('.status [role="status"]')).toHaveText("Done. Their addresses are deleted.");
    await expect($("#to-take-off-title")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("copies the addresses, separated by commas", async () => {
    await browser.url("/deaftly/testers");
    await $("#to-add-title").waitForExist();
    await browser.execute(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async text => {
            document.body.dataset.copied = text;
          },
        },
      });
    });
    await $('section[aria-labelledby="to-add-title"]').$("button=Copy addresses").click();
    await expect($('.status [role="status"]')).toHaveText("Copied 2 addresses.");
    await expect($("body")).toHaveAttribute("data-copied", "tester.four@example.com, tester.five@example.com");
  });

  it("asks before deleting every tester, and Keep them changes nothing", async () => {
    const mock = await browser.mock(api(TESTERS));
    await mock.respond({ ...NOBODY, testers: [person("t", { addedAt: "2026-12-20T12:00:00.000Z" })] }, HERE);
    await browser.url("/deaftly/testers");
    await $("button=Delete every tester").click();
    await expect($("button=Keep them")).toBeFocused();
    await $("button=Keep them").click();
    await expect($("button=Delete every tester")).toBeFocused();
    expect(mock.calls).toHaveLength(1);
    await $("button=Delete every tester").click();
    await $("button=Delete for good").click();
    await expect($('.status [role="status"]')).toHaveText("Every tester and sign-up is deleted.");
    expect(mock.calls).toHaveLength(3);
    await browser.mockRestoreAll();
  });

  it("sends you the emails and says so, or why it couldn't", async () => {
    const send = await browser.mock(api(`${TESTERS}/test-emails`), { method: "post" });
    await send.respondOnce({ ok: true }, HERE);
    await browser.url("/deaftly/testers");
    await $("button=Send me the emails").click();
    await expect($('.status [role="status"]')).toHaveText(
      "Sent all three. Their confirm and leave links don't do anything.",
    );
    await send.respondOnce({ error: "tester-email-failed" }, { statusCode: 502, ...HERE });
    await $("button=Send me the emails").click();
    await expect($('.status [role="alert"]')).toHaveText("Couldn't send the test emails: try again in a minute.");
    await browser.mockRestoreAll();
  });
});

describe("inbox", () => {
  it("shows who, when, the subject, a line of the message, and what it needs", async () => {
    await mockList([longItem({ starred: true, replyOwedAt: new Date().toISOString() })]);
    await browser.setViewport({ width: 1280, height: 900 });
    await browser.url(CL_INBOX);
    await row("long").waitForExist();
    await expect(row("long").$(".row-who")).toHaveText(expect.stringMatching(/^Unread:\s+Sam Lee$/));
    await expect(row("long").$(".unread-mark")).toBeDisplayed();
    await expect(row("long").$(".row-title")).toHaveText(LONG_SUBJECT);
    await expect(row("long").$(".row-time")).toHaveText(expect.stringMatching(/^Starred,\s+\d\d:\d\d$/));
    await expect(row("long").$(".row-preview")).toHaveText("I could not find the export button anywhere in the app");
    expect(
      await row("long")
        .$$(".row-tags > *")
        .map(tag => tag.getText()),
    ).toEqual(["Reply owed", "Feedback"]);
    await expect($(".list-pane .avatar")).not.toBeExisting();
    await browser.mockRestoreAll();
  });

  it("says when there's no name, gives an email no label, and runs to both edges", async () => {
    await mockList([
      longItem({ contactName: null, contactEmail: null, kind: "email", readAt: "2026-12-01T10:00:00Z" }),
    ]);
    await browser.url(CL_INBOX);
    await expect(row("long").$(".row-who")).toHaveText("No name given");
    await expect(row("long").$$(".row-tags > *")).toBeElementsArrayOfSize(0);
    const edges = await browser.execute(
      el => {
        const pane = el.closest(".list-scroll").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return [Math.round(box.left - pane.left), Math.round(pane.right - box.right)];
      },
      await row("long"),
    );
    expect(edges).toEqual([0, 0]);
    await browser.mockRestoreAll();
  });

  it("groups messages under Today, Yesterday and Earlier", async () => {
    const ago = days => new Date(Date.now() - days * 86_400_000).toISOString();
    await mockList([0, 1, 5, 9].map(days => longItem({ id: `d${days}`, lastActivityAt: ago(days) })));
    await browser.url(CL_INBOX);
    await row("d0").waitForExist();
    const groups = await browser.execute(() =>
      [...document.querySelectorAll(".days section")].map(section => [
        section.querySelector("h3").textContent,
        [...section.querySelectorAll("li")].map(li => li.dataset.id),
      ]),
    );
    expect(groups).toEqual([
      ["Today", ["d0"]],
      ["Yesterday", ["d1"]],
      ["Earlier", ["d5", "d9"]],
    ]);
    await browser.mockRestoreAll();
  });

  it("scrolls the list and the message by themselves, with the reply box always in view", async () => {
    const list = await browser.mock(api("/api/items?*"));
    await list.respond({
      items: Array.from({ length: 30 }, (_, n) => longItem({ id: `m${n}` })),
      next: null,
    });
    await browser.url(`${DEAFTLY_INBOX}/${ids().email}`);
    await $("#reply-text").waitForExist();
    await row("m0").waitForExist();
    const sizes = await browser.execute(() => {
      const list = document.querySelector(".list-scroll");
      list.scrollTo(0, list.scrollHeight);
      return {
        page: document.documentElement.scrollHeight - window.innerHeight,
        listScrolled: list.scrollTop > 0,
        readerScrolled: document.querySelector(".reader").scrollTop,
      };
    });
    expect(sizes).toEqual({ page: 0, listScrolled: true, readerScrolled: 0 });
    await expect($("#reply-text")).toBeDisplayedInViewport();
    await browser.mockRestoreAll();
  });

  it("truncates a 60-character subject in the list and keeps the time visible", async () => {
    await mockList([longItem()]);
    await browser.setViewport({ width: 1280, height: 900 });
    await browser.url(CL_INBOX);
    await row("long").waitForExist();
    expect(await isClipped(row("long").$(".row-title"))).toBe(true);
    await expect(row("long").$(".row-time")).toBeDisplayedInViewport();
    await browser.setViewport({ width: 375, height: 812 });
    try {
      await browser.url(CL_INBOX);
      await row("long").waitForExist();
      expect(await isClipped(row("long").$(".row-title"))).toBe(true);
      await expect(row("long").$(".row-time")).toBeDisplayedInViewport();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
      await browser.mockRestoreAll();
    }
  });

  it("marks the open row", async () => {
    const { star, archive } = ids();
    await browser.url(`${CL_INBOX}/${star}`);
    await listLoaded();
    await expect(row(star).$("a")).toHaveAttribute("aria-current", "true");
    const background = async id =>
      browser.execute(el => getComputedStyle(el).backgroundColor, await $(`li[data-id="${id}"] a`));
    expect(await background(star)).not.toBe(await background(archive));
  });

  it("has search with the filter button inside it, then All, Reply owed with its count, and Junk", async () => {
    await browser.url(CL_INBOX);
    await listLoaded();
    await expect($("#filter-q")).toHaveElementClass("cs-input");
    await expect($(".views")).toHaveAttribute("aria-label", "Show");
    await expect($(".views").$("button=All")).toHaveAttribute("aria-pressed", "true");
    await expect($(".views").$("button*=Reply owed")).toHaveAttribute("aria-pressed", "false");
    await expect($(".views").$("button*=Reply owed").$(".cs-nav-count")).toHaveText(
      expect.stringMatching(/^\d+\s+waiting$/),
    );
    await expect($(".views").$("button=Junk")).toBeExisting();
    const more = $(".search-row").$("button=More filters");
    await expect(more).toHaveElementClass("cs-button");
    await expect(more).toHaveAttribute("title", "More filters");
    expect(await sizeOf(more)).toEqual({ width: 32, height: 32 });
    await more.click();
    await expect($("#filter-kind")).toHaveElementClass("cs-input");
  });

  it("shows two panes from 768px, and one pane below with a way back", async () => {
    const { star } = ids();
    await browser.setViewport({ width: 768, height: 900 });
    try {
      await browser.url(`${CL_INBOX}/${star}`);
      await $(".item-header .cs-title").waitForExist();
      await expect($(".list-pane")).toBeDisplayed();
      await expect($(".detail-pane")).toBeDisplayed();
      await browser.setViewport({ width: 767, height: 900 });
      await expect($(".list-pane")).not.toBeDisplayed();
      await expect($(".detail-pane")).toBeDisplayed();
      await $(".message-bar").$("a=Back to the inbox").click();
      await expect($(".list-pane")).toBeDisplayed();
      await expect($(".detail-pane")).not.toBeDisplayed();
      await row(star).$("a").click();
      await expect($(".list-pane")).not.toBeDisplayed();
      await expect($(".detail-pane")).toBeDisplayed();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("shows the first line of what they wrote under each row, as text", async () => {
    const { noEmail, hostile } = ids();
    await browser.url(CL_INBOX);
    await listLoaded();
    await expect(row(noEmail).$(".row-preview")).toHaveText("I could not find the export button.");
    await expect(row(hostile).$(".row-preview")).toHaveText("<img src=x onerror=alert(1)>");
    await expect(row(hostile).$("img")).not.toBeExisting();
  });

  it("filters by search text, and keeps the filter across a reload", async () => {
    const { unread, star } = ids();
    await browser.url(CL_INBOX);
    await listLoaded();
    await expect(row(star)).toBeExisting();
    await $("#filter-q").setValue(`Unread subject ${browser.capabilities.browserName}`);
    await browser.waitUntil(async () => !(await row(star).isExisting()));
    await expect(row(unread)).toBeExisting();
    expect(await browser.getUrl()).toContain("q=Unread+subject");
    await browser.refresh();
    await expect($("#filter-q")).toHaveValue(`Unread subject ${browser.capabilities.browserName}`);
    await expect(row(unread)).toBeExisting();
    await expect(row(star)).not.toBeExisting();
  });

  it("shows only its own product's items, and filters by kind and state", async () => {
    const { consent, email, hostile, noEmail } = ids();
    await browser.url(DEAFTLY_INBOX);
    await listLoaded();
    await expect(row(consent)).toBeExisting();
    await expect(row(email)).toBeExisting();
    await expect(row(hostile)).not.toBeExisting();
    await $(".search-row").$("button=More filters").click();
    await $("#filter-kind").selectByAttribute("value", "email");
    await browser.waitUntil(async () => !(await row(consent).isExisting()));
    await expect(row(email)).toBeExisting();
    await browser.url(CL_INBOX);
    await listLoaded();
    await expect(row(noEmail)).toBeExisting();
    await $(".views").$("button*=Reply owed").click();
    await browser.waitUntil(async () => !(await row(noEmail).isExisting()));
    await expect(row(SHARED_OWED)).toBeExisting();
    expect(await browser.getUrl()).toContain(`${CL_INBOX}?state=reply-owed`);
  });

  it("sends the old inbox address to the product's inbox, and anything else to Home", async () => {
    await browser.url("/inbox?product=deaftly&state=reply-owed");
    await browser.waitUntil(async () => (await browser.getUrl()).includes(`${DEAFTLY_INBOX}?state=reply-owed`));
    await browser.url("/inbox?q=export");
    await expect($("h1")).toHaveText("Home");
  });

  it("shows not found for a product nobody has", async () => {
    await browser.url("/no-such-product");
    await expect($("h1")).toHaveText("Not found");
  });

  it("marks an item read when it is opened", async () => {
    const { unread } = ids();
    const search = encodeURIComponent(`Unread subject ${browser.capabilities.browserName}`);
    await browser.url(`${CL_INBOX}?q=${search}`);
    await expect(row(unread)).toHaveAttribute("data-unread", "true");
    await row(unread).$("a").click();
    await expect($(".item-header .cs-title")).toHaveText(`Unread subject ${browser.capabilities.browserName}`);
    await browser.waitUntil(async () => (await row(unread).getAttribute("data-unread")) === null);
    await browser.url(`${CL_INBOX}?state=new&q=${search}`);
    await listLoaded();
    await expect(row(unread)).not.toBeExisting();
  });
});

describe("item", () => {
  it("has its actions along the top, then the subject, who wrote it and when, and the message", async () => {
    await openItem(ids().email);
    const parts = [
      ".toolbar",
      ".item-header .cs-title",
      ".message-head",
      ".message-body",
      ".message-details",
      "#reply-text",
    ];
    const inOrder = await browser.execute(
      selectors =>
        selectors
          .map(selector => document.querySelector(selector))
          .every(
            (part, n, all) => n === 0 || all[n - 1].compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
      parts,
    );
    expect(inOrder).toBe(true);
    await expect($(".message-head strong")).toHaveText("asker@example.test");
    await expect($(".message-head time")).toBeDisplayed();
  });

  it("has a toolbar of 32px icons with Delete last, at the far end, named and with tooltips", async () => {
    await openItem(ids().email);
    const controls = await $(".toolbar").$$("button, a");
    const names = [];
    for (const control of controls) {
      await expect(control).toHaveElementClass("cs-button");
      expect(await sizeOf(control)).toEqual({ width: 32, height: 32 });
      const title = await control.getAttribute("title");
      expect(title).toBeTruthy();
      expect(await control.$(".visually-hidden").getText()).toBe(title);
      names.push(title);
    }
    expect(names).toEqual(["Archive", "Star", "Create GitHub issue", "Quote", "Delete"]);
    await expect(controls[4]).toHaveElementClass("cs-destructive");
    const edge = await browser.execute(
      (last, group) => last.getBoundingClientRect().right >= group.getBoundingClientRect().right - 1,
      await controls[4],
      await $(".toolbar"),
    );
    expect(edge).toBe(true);
  });

  it("makes the toolbar buttons 44px on a coarse pointer", async () => {
    await openItem(ids().email);
    const widths = await browser.execute(() => {
      const found = [];
      const visit = rules => {
        for (const rule of rules) {
          if (rule.media?.mediaText.includes("pointer: coarse") && rule.cssRules) {
            for (const inner of rule.cssRules) {
              if (inner.selectorText?.includes("icon-button")) found.push(inner.style.width);
            }
          }
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
      return found;
    });
    expect(widths).toContain("44px");
  });

  it("keeps the other details to one line that opens", async () => {
    await openItem(ids().email);
    const details = $(".message-details");
    await expect(details.$("summary")).toHaveText(expect.stringContaining("Email"));
    await expect(details.$("dl.cs-kv")).not.toBeDisplayed();
    await details.$("summary").click();
    await expect(details.$("dl.cs-kv")).toBeDisplayed();
    await expect(details.$("dl.cs-kv").$$("dt")[0]).toHaveText("Received");
  });

  it("renders hostile message text literally, and fences it in the issue draft", async () => {
    await openItem(ids().hostile);
    await expect($(".message-body")).toHaveText(HOSTILE_MESSAGE);
    expect(await browser.execute(() => document.querySelectorAll(".message-body img, .message-body b").length)).toBe(0);
    await toolbarButton("Create GitHub issue").click();
    await browser.waitUntil(async () => (await $("#draft-body").getValue()).length > 0);
    const body = await $("#draft-body").getValue();
    expect(body.startsWith("````text\n<img src=x onerror=alert(1)>")).toBe(true);
    expect(body).toContain("\n````\n");
  });

  it("says why you can't reply when there's no address, in place of the reply box", async () => {
    await openItem(ids().noEmail);
    await expect($("#reply-text")).not.toBeExisting();
    await expect($(".no-reply")).toHaveText("They didn't leave an email address, so you can't reply.");
  });

  it("has a one-line reply box that grows, and says who the reply goes to and from", async () => {
    await openItem(ids().email);
    const box = $("#reply-text");
    expect((await sizeOf(box)).height).toBe(32);
    await expect($(".reply-addresses")).not.toBeDisplayed();
    await box.click();
    await expect($(".reply-addresses")).toHaveText("To asker@example.test, from hello@deaftly.com. Plain text.");
    expect((await sizeOf(box)).height).toBeGreaterThan(100);
  });

  it("sends a reply and appends it to the thread", async () => {
    await openItem(ids().reply);
    await $("#reply-text").setValue("Yes: Settings, then Export.");
    await $("button=Send reply").click();
    await expect($$(".message")).toBeElementsArrayOfSize(2);
    await expect($(".message.out .message-body")).toHaveText("Yes: Settings, then Export.");
    await expect($("#reply-text")).toHaveValue("");
  });

  it("shows why a reply failed, and keeps what was typed", async () => {
    const replies = await browser.mock(api("/api/items/*/replies"), { method: "post" });
    replies.respond({ error: "send-failed" }, { statusCode: 502, fetchResponse: false });
    await openItem(ids().email);
    await $("#reply-text").setValue("Yes, it does.");
    await $("button=Send reply").click();
    await expect($('[aria-label="Reply"] [role=alert]')).toHaveText(
      "Couldn't send the reply, and nothing was sent: try again in a minute.",
    );
    await expect($("#reply-text")).toHaveValue("Yes, it does.");
    await expect($$(".message")).toBeElementsArrayOfSize(1);
    await browser.mockRestoreAll();
  });

  it("opens an editable issue draft, and says when GitHub can't be reached", async () => {
    await openItem(ids().email);
    await toolbarButton("Create GitHub issue").click();
    await browser.waitUntil(
      async () => (await $("#draft-title").isExisting()) && (await $("#draft-title").getValue()) !== "",
    );
    await expect($("#draft-repo")).toHaveValue("oneloneraven/deaftly");
    await expect($("#draft-body")).toHaveValue(expect.stringContaining("Does it work with captions turned off?"));
    await $("#draft-title").setValue("Captions off");
    await $("button=Create issue").click();
    await expect($('[aria-label="GitHub issue draft"] [role=alert]')).toHaveText(
      "Couldn't create the issue: GitHub isn't connected on this server yet.",
    );
    await expect($("#draft-title")).toHaveValue("Captions off");
    await expect(toolbarButton("Create GitHub issue")).toBeExisting();
  });

  it("shows the formatted version only on request, in a sandbox that runs nothing", async () => {
    const page = await browser.url(`/items/${ids().email}`);
    await $(".item-header .cs-title").waitForExist();
    await expect($(".formatted iframe")).not.toBeExisting();
    await $("button=Show formatted").click();
    await expect($(".formatted iframe")).toHaveAttribute("sandbox", "");
    await expect($(".formatted figcaption")).toHaveText("Formatted view");
    const formatted = await page.frame({ selector: ".formatted iframe" });
    await expect(formatted.$("#formatted")).toHaveText("Formatted hello");
    await expect(formatted.$("#ran")).not.toBeExisting();
    await toolbarButton("Star").click();
    await browser.waitUntil(async () => (await toolbarButton("Star").getAttribute("aria-pressed")) === "true");
    await expect(formatted.$("#formatted")).toHaveText("Formatted hello");
    await $("button=Hide formatted").click();
    await expect($(".formatted iframe")).not.toBeExisting();
  });

  it("links to the GitHub issue once there is one", async () => {
    await openItem(ids().linked);
    const link = $(".toolbar").$("a=View GitHub issue #7");
    await expect(link).toHaveAttribute("href", ISSUE_URL);
    await expect(toolbarButton("Create GitHub issue")).not.toBeExisting();
  });

  it("collapses the opener when a panel is cancelled", async () => {
    await openItem(ids().email);
    await toolbarButton("Create GitHub issue").click();
    await expect(toolbarButton("Create GitHub issue")).toHaveAttribute("aria-expanded", "true");
    await $('[aria-label="GitHub issue draft"]').$("button=Cancel").click();
    await expect($('[aria-label="GitHub issue draft"]')).not.toBeDisplayed();
    await expect(toolbarButton("Create GitHub issue")).toHaveAttribute("aria-expanded", "false");
  });

  it("disables quoting, with the reason, when there is no consent", async () => {
    await openItem(ids().noEmail);
    await expect(toolbarButton("Quote")).toBeDisabled();
    await expect($("#reason-quote")).toHaveText("No consent to quote.");
  });

  it("saves a selected quote and approves it", async () => {
    await openItem(ids().consent);
    await toolbarButton("Quote").click();
    await expect($("button=Save quote")).toBeDisabled();
    await browser.execute(() => {
      const body = document.querySelector(".message.in .message-body");
      if (body) window.getSelection()?.selectAllChildren(body);
    });
    await browser.waitUntil(async () => (await $("button=Save quote").isEnabled()) === true);
    await $("button=Save quote").click();
    const quote = $(".quote");
    await quote.waitForExist();
    await expect(quote.$("blockquote")).toHaveText(CONSENT_MESSAGE);
    await expect(quote).toHaveAttribute("data-status", "waiting");
    await quote.$("button=Approve").click();
    await browser.waitUntil(async () => (await $(".quote").getAttribute("data-status")) === "approved");
    await expect($(".quote .quote-status")).toHaveText("Approved");
  });

  it("stars and keeps the star", async () => {
    await openItem(ids().star);
    await toolbarButton("Star").click();
    await browser.waitUntil(async () => (await toolbarButton("Star").getAttribute("aria-pressed")) === "true");
    await browser.refresh();
    await $(".item-header .cs-title").waitForExist();
    await expect(toolbarButton("Star")).toHaveAttribute("aria-pressed", "true");
  });

  it("archives and unarchives, and the row leaves the active list", async () => {
    const { archive } = ids();
    await openItem(archive);
    await listLoaded();
    await expect(row(archive)).toBeExisting();
    await toolbarButton("Archive").click();
    await $("button=Unarchive").waitForExist();
    await browser.waitUntil(async () => !(await row(archive).isExisting()));
    await $("button=Unarchive").click();
    await $("button=Archive").waitForExist();
    await browser.waitUntil(async () => row(archive).isExisting());
  });

  it("deletes only after the inline confirmation", async () => {
    const { remove } = ids();
    await openItem(remove);
    await toolbarButton("Delete").click();
    await expect($(".confirm")).toHaveText(expect.stringContaining("Delete this and its quotes for good?"));
    await $("button=Keep it").click();
    await expect($(".confirm")).not.toBeExisting();
    await toolbarButton("Delete").click();
    await $("button=Delete for good").click();
    await browser.waitUntil(async () => new URL(await browser.getUrl()).pathname === CL_INBOX);
    await expect(row(remove)).not.toBeExisting();
    await expect($(".item-header .cs-title")).not.toBeExisting();
    await expect($(".split")).not.toHaveElementClass("has-item");
    await expect($(".detail-pane .empty")).toBeExisting();
    const status = await browser.execute(async id => (await fetch(`/api/items/${id}`)).status, remove);
    expect(status).toBe(404);
  });
});

describe("junk", () => {
  it("lists junk and moves an item back", async () => {
    const { junk } = ids();
    await browser.url(CL_INBOX);
    await listLoaded();
    await $(".views").$("button=Junk").click();
    await expect($(".hub-body h2")).toHaveText("Junk");
    await expect($(".junk-rows ul.rows")).toBeExisting();
    await expect(row(junk)).toBeExisting();
    await expect($("button=Show more")).not.toBeDisplayed();
    await row(junk).$("button=Not junk").click();
    await browser.waitUntil(async () => !(await row(junk).isExisting()));
    await browser.url(`${CL_INBOX}?q=${encodeURIComponent(`Cheap pills ${browser.capabilities.browserName}`)}`);
    await expect(row(junk)).toBeExisting();
  });

  it("deletes a junk item for good only after the inline confirmation", async () => {
    const { junkRemove } = ids();
    await browser.url(`${CL_INBOX}?state=junk`);
    await row(junkRemove).waitForExist();
    await expect(row(junkRemove).$("button=Not junk")).toHaveElementClass("cs-button");
    await row(junkRemove).$("button=Delete for good").click();
    await expect(row(junkRemove).$(".confirm")).toHaveText(expect.stringContaining("Delete this for good?"));
    await row(junkRemove).$("button=Keep it").click();
    await expect(row(junkRemove).$(".confirm")).not.toBeExisting();
    await row(junkRemove).$("button=Delete for good").click();
    await row(junkRemove).$(".confirm").$("button=Delete for good").click();
    await browser.waitUntil(async () => !(await row(junkRemove).isExisting()));
    const status = await browser.execute(async id => (await fetch(`/api/items/${id}`)).status, junkRemove);
    expect(status).toBe(404);
  });

  it("truncates a 60-character subject and keeps both actions in view at 375px", async () => {
    const { counts } = hubMocks();
    await mockHome({ counts, items: { items: [longItem({ junk: true })], next: null } });
    await browser.setViewport({ width: 375, height: 812 });
    try {
      await browser.url(`${CL_INBOX}?state=junk`);
      await row("long").waitForExist();
      expect(await isClipped(row("long").$(".row-title"))).toBe(true);
      await expect(row("long").$("button=Not junk")).toBeDisplayedInViewport();
      await expect(row("long").$("button=Delete for good")).toBeDisplayedInViewport();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
      await browser.mockRestoreAll();
    }
  });
});

describe("live updates", () => {
  beforeEach(async () => {
    // Chrome never releases a request that was in flight when a mock was set, so start from a page that's done loading.
    await browser.url("/");
    await $(".cs-topbar time.updated").waitForExist();
  });

  const refresh = () => browser.execute(() => document.dispatchEvent(new Event("visibilitychange")));
  const stamp = () => $(".cs-topbar time.updated");
  const focusedHref = () => browser.execute(() => document.activeElement?.getAttribute("href") ?? null);

  /** Home with nothing waiting, and the mocks to make a release arrive. */
  async function quietHub() {
    const { counts, items, releases } = hubMocks({ releasesWaiting: 0 });
    const quiet = { ...counts, releasesWaiting: 0 };
    const countsMock = await browser.mock(api("/api/counts"));
    await countsMock.respond(quiet);
    await browser.mock(api("/api/items*")).then(mock => mock.respond(items));
    const releasesMock = await browser.mock(api("/api/releases*"));
    await releasesMock.respond({ releases: [] });
    return {
      countsMock,
      async arrive() {
        const busy = hubMocks();
        await countsMock.respond(busy.counts);
        await releasesMock.respond(releases);
      },
    };
  }

  /**
   * A product's detail for its Health and Usage pages.
   * @param {string} monitorStatus
   * @param {number} visits
   */
  const productDetail = (monitorStatus, visits) => ({
    slug: "cl",
    health: {
      status: monitorStatus === "up" ? "healthy" : "failing",
      reason: null,
      link: null,
      checkedAt: null,
      monitors: [{ name: "App", url: "https://uptime.example/monitors/1", status: monitorStatus }],
    },
    usage: [
      {
        metric: "visits",
        label: "Visits in the last 30 days",
        value: visits,
        series: [
          { day: "a", value: 1 },
          { day: "b", value: 2 },
        ],
        change: null,
        link: null,
        breakdown: false,
      },
    ],
    requests: [],
    gated: [],
  });

  it("shows a release that arrives while Home is open, in its summary and the nav, and says when it updated", async () => {
    const hub = await quietHub();
    await browser.url("/");
    await postRow("cl").waitForExist();
    await expect(needsRow("release")).not.toBeExisting();
    await expect(stamp()).toHaveText(expect.stringMatching(/^Updated \d\d:\d\d$/));
    await hub.arrive();
    await refresh();
    await expect(needsRow("release")).toBeExisting();
    await expect($("nav[aria-label=Main]").$("a*=Climbing Logbook").$(".cs-nav-count:not(.cs-quiet)")).toHaveText(
      expect.stringContaining("2"),
    );
  });

  it("leaves Home as it is when nothing changed", async () => {
    const hub = await quietHub();
    await browser.url("/");
    await postRow("cl").waitForExist();
    await browser.execute(() => {
      /** @type {any} */ (document.querySelector(".summary section.post")).kept = true;
    });
    const before = hub.countsMock.calls.length;
    await refresh();
    await browser.waitUntil(async () => hub.countsMock.calls.length > before);
    await browser.pause(200);
    const kept = await browser.execute(
      () => /** @type {any} */ (document.querySelector(".summary section.post"))?.kept === true,
    );
    expect(kept).toBe(true);
  });

  it("keeps focus on the same link when Home redraws", async () => {
    const hub = await quietHub();
    await browser.url("/");
    const href = `${CL_INBOX}?state=reply-owed`;
    await postRow("cl").$(`a[href="${href}"]`).waitForExist();
    await browser.execute(
      selector => /** @type {HTMLElement} */ (document.querySelector(selector)).focus(),
      `.summary a[href="${href}"]`,
    );
    await hub.arrive();
    await refresh();
    await needsRow("release").waitForExist();
    expect(await focusedHref()).toBe(href);
    const inPost = await browser.execute(() => document.activeElement?.closest(".summary section.post") !== null);
    expect(inPost).toBe(true);
  });

  it("keeps the last update time when a refresh fails", async () => {
    const hub = await quietHub();
    await browser.url("/");
    await postRow("cl").waitForExist();
    const at = await stamp().getAttribute("datetime");
    await hub.countsMock.respond({ error: "internal" }, { statusCode: 500 });
    const before = hub.countsMock.calls.length;
    await refresh();
    await browser.waitUntil(async () => hub.countsMock.calls.length > before);
    await browser.pause(200);
    await expect(stamp()).toHaveAttribute("datetime", at);
    await expect(postRow("cl")).toBeExisting();
  });

  it("shows a release that arrives while a product's overview is open", async () => {
    const release = $('section[aria-labelledby="needs-title"] tr[data-kind="release"]');
    await browser.url("/climbing-logbook");
    await expect(stamp()).toBeExisting();
    const hub = await quietHub();
    await refresh();
    await expect(release).not.toBeExisting();
    await hub.arrive();
    await refresh();
    await expect(release).toBeExisting();
  });

  it("moves a release to History and redraws it when it's decided elsewhere", async () => {
    const { counts, releases } = hubMocks();
    const [pending] = releases.releases;
    await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
    const list = await browser.mock(api("/api/releases?*"));
    await list.respond({ releases: [{ ...pending, id: SHARED_RELEASE }] });
    await browser.mock(api("/api/products/climbing-logbook")).then(mock => mock.respond({ gated: [] }));
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(releaseDetail("pending"));
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const waiting = $(`.environments tr[data-release="${SHARED_RELEASE}"]`);
    const decided = $(`[aria-labelledby="history-title"] tr[data-id="${SHARED_RELEASE}"]`);
    await expect(waiting).toHaveText(expect.stringContaining("is waiting to go to"));
    await expect(decided).not.toBeExisting();
    await expect(decide()).toBeExisting();
    await list.respond({ releases: [{ ...pending, id: SHARED_RELEASE, state: "approved" }] });
    await detail.respond(releaseDetail("approved"));
    await refresh();
    await expect(decided).toHaveText(expect.stringContaining("Approved"));
    await expect(waiting).not.toHaveText(expect.stringContaining("is waiting to go to"));
    await expect($("main")).toHaveText(expect.stringContaining("This release was approved."));
    await expect(decide()).not.toBeExisting();
  });

  it("leaves a release alone while a rejection note is being written", async () => {
    const { counts, releases } = hubMocks();
    const [pending] = releases.releases;
    await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
    await browser
      .mock(api("/api/releases?*"))
      .then(mock => mock.respond({ releases: [{ ...pending, id: SHARED_RELEASE }] }));
    await browser.mock(api("/api/products/climbing-logbook")).then(mock => mock.respond({ gated: [] }));
    const detail = await browser.mock(api(`/api/releases/${SHARED_RELEASE}`), { method: "get" });
    await detail.respond(releaseDetail("pending"));
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    const note = $("#release-note");
    await note.setValue("Holding this back");
    await detail.respond(releaseDetail("approved"));
    const before = detail.calls.length;
    await refresh();
    await browser.pause(500);
    expect(detail.calls.length).toBe(before);
    await expect(note).toHaveValue("Holding this back");
  });

  it("keeps focus on the same release's row when another arrives above it", async () => {
    const { counts, releases } = hubMocks();
    const [first] = releases.releases;
    const second = { ...first, id: "r2", ref: "v2.1.0", createdAt: new Date(Date.now() - 60_000).toISOString() };
    const third = { ...first, id: "r3", ref: "v2.2.0", createdAt: new Date().toISOString() };
    await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
    const list = await browser.mock(api("/api/releases?*"));
    await list.respond({ releases: [second, first] });
    await browser.mock(api("/api/products/climbing-logbook")).then(mock => mock.respond({ gated: [] }));
    await browser.url("/climbing-logbook/releases");
    const link = id => `.environments tr[data-release="${id}"] .next a`;
    await $(link("r1")).waitForExist();
    await browser.execute(
      selector => /** @type {HTMLElement} */ (document.querySelector(selector)).focus(),
      link("r1"),
    );
    await list.respond({ releases: [third, second, first] });
    await refresh();
    await $(link("r3")).waitForExist();
    const focused = await browser.execute(() => document.activeElement?.closest("tr")?.getAttribute("data-release"));
    expect(focused).toBe("r1");
  });

  it("shows a message that arrives while the inbox is open, keeping focus on the same message", async () => {
    const first = longItem({ id: "first", subject: "First" });
    const arriving = longItem({ id: "arriving", subject: "Arriving", lastActivityAt: new Date().toISOString() });
    const { counts } = hubMocks();
    await browser.mock(api("/api/counts")).then(mock => mock.respond(counts));
    const items = await browser.mock(api("/api/items*"));
    await items.respond({ items: [first], next: null });
    await browser.url(CL_INBOX);
    await row("first").waitForExist();
    await browser.execute(() => /** @type {HTMLElement} */ (document.querySelector('li[data-id="first"] a')).focus());
    await items.respond({ items: [arriving, first], next: null });
    await refresh();
    await row("arriving").waitForExist();
    const focused = await browser.execute(() => document.activeElement?.closest("li")?.getAttribute("data-id"));
    expect(focused).toBe("first");
  });

  it("doesn't say when a figure's breakdown updated, because it doesn't refresh", async () => {
    await browser.url("/climbing-logbook/usage");
    await expect(stamp()).toBeDisplayed();
    await browser.url("/climbing-logbook/usage/downloads");
    await expect(stamp()).not.toBeDisplayed();
  });

  it("updates Health and Usage when their figures change", async () => {
    const product = await browser.mock(api("/api/products/climbing-logbook"));
    await product.respond(productDetail("up", 420));
    await browser.url("/climbing-logbook/health");
    await expect($('.monitors tr[data-status="up"]')).toBeExisting();
    await product.respond(productDetail("down", 420));
    await refresh();
    await expect($('.monitors tr[data-status="down"]')).toBeExisting();
    await browser.url("/climbing-logbook/usage");
    const visits = $('.usage [data-metric="visits"] .cs-stat-value');
    await expect(visits).toHaveText("420");
    await product.respond(productDetail("down", 512));
    await refresh();
    await expect(visits).toHaveText("512");
  });
});

describe("promoting a beta", () => {
  const PROMOTE = "/api/products/deaftly/parts/app/promote";
  const RELEASES = "/deaftly/releases";
  const environment = (part = "app") => $(`.environments tr[data-part="${part}"]`);
  const dialog = () => $("dialog.promote-dialog");
  // One selector, so a redraw of the table can't leave the search inside a row that's gone.
  const starting = () => $('.environments tr[data-part="app"] .starting');
  const changes = target =>
    dialog()
      .$(`[data-target="${target}"]`)
      .execute(section =>
        [...section.querySelectorAll("dl > div")].map(
          row => `${row.querySelector("dt").textContent}: ${row.querySelector("dd").textContent}`,
        ),
      );

  const deaftlyCounts = (release = null) => ({
    new: 0,
    open: 0,
    replyOwed: 0,
    releasesWaiting: release ? 1 : 0,
    byProduct: {
      deaftly: {
        name: "Deaftly",
        route: "deaftly",
        colour: "ember",
        new: 0,
        open: 0,
        replyOwed: 0,
        latestRelease: null,
        signals: {
          health: { status: "unmonitored", reason: null, link: null, checkedAt: null },
          engagement: [],
          beta: null,
          parts: [
            {
              id: "app",
              name: "App",
              repos: ["oneloneraven/deaftly"],
              promoteRepo: "oneloneraven/deaftly",
              beta: {
                version: "v1.17.0",
                production: "v1.16.4",
                since: new Date(Date.now() - 3 * 86_400_000).toISOString(),
                releases: 7,
                amber: false,
              },
              health: { status: "unmonitored", reason: null, link: null, checkedAt: null },
              engagement: [],
              latestRelease: null,
            },
          ],
        },
      },
    },
  });

  const promoteRelease = (promoteTag, approveUrl = "https://coraxia.example/approve?release=p1") => ({
    id: "p1",
    product: "deaftly",
    productName: "Deaftly",
    repo: "oneloneraven/deaftly",
    ref: promoteTag,
    sha: "abcdef1234567",
    environment: "release",
    state: "pending",
    promoteTag,
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    approveUrl,
  });

  it("shows the app's beta with a Promote button, from the real data", async () => {
    await browser.url(RELEASES);
    await environment().waitForExist();
    await expect(environment().$(".beta-version")).toHaveText("v1.17.0");
    await expect(environment().$(".next")).toHaveText(
      expect.stringContaining("7 releases, 3 days ahead of production"),
    );
    await expect(environment().$("button=Promote")).toBeExisting();
    await expect(environment("website").$(".beta-version")).not.toBeExisting();
    await expect(environment("website").$("button")).not.toBeExisting();
  });

  it("asks first, says what production changes where, and cancels without sending anything", async () => {
    const mock = await browser.mock(api(PROMOTE), { method: "post" });
    await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202 });
    await browser.url(RELEASES);
    await environment().$("button=Promote").click();
    await dialog().waitForDisplayed();
    await expect(dialog().$("h2")).toHaveText("Promote v1.17.0");
    expect(await changes("production")).toEqual([
      "GitHub: v1.17.0 changes from a pre-release to the latest release.",
      "Website: deaftly.com rebuilds to offer v1.17.0 as the download.",
      "Google Play: Production track, only if PLAY_PRODUCTION_ENABLED is on in Deaftly's GitHub settings.",
    ]);
    await expect(dialog()).toHaveText(expect.stringContaining("Nothing goes out until you approve it in Coraxia."));
    await expect(dialog()).toHaveAttribute("aria-labelledby", "promote-title-app");
    await dialog().$("button=Cancel").click();
    await expect(dialog()).not.toBeExisting();
    await environment().$("button=Promote").click();
    await dialog().waitForDisplayed();
    await browser.keys("Escape");
    await expect(dialog()).not.toBeExisting();
    expect(mock.calls).toHaveLength(0);
  });

  it("sends the request for the part, once, when confirmed", async () => {
    const mock = await browser.mock(api(PROMOTE), { method: "post" });
    await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202 });
    await browser.url(RELEASES);
    await environment().$("button=Promote").click();
    await dialog().$("button=Release to Production").click();
    await browser.waitUntil(async () => mock.calls.length === 1);
    await expect(dialog()).not.toBeExisting();
    expect(mock.calls[0].postData).toBe("{}");
  });

  it("closes and says in the row that it's starting, when a Promote for the tag was just requested", async () => {
    const mock = await browser.mock(api(PROMOTE), { method: "post" });
    await mock.respond({ tag: "v1.17.0", started: false, release: null }, { statusCode: 200, fetchResponse: false });
    await browser.url(RELEASES);
    await environment().$("button=Promote").click();
    await dialog().$("button=Release to Production").click();
    await expect(dialog()).not.toBeExisting();
    await expect(starting()).toHaveText(
      "v1.17.0 to Production\nStarting. Waiting for GitHub to ask for your approval.",
    );
    await expect(environment().$("button=Promote")).not.toBeExisting();
  });

  it("says what went wrong in the dialog and keeps it open, when Engage can't start the release", async () => {
    await browser.url(RELEASES);
    await environment().$("button=Promote").click();
    await dialog().$("button=Release to Production").click();
    const problem = dialog().$('[data-target="production"] [role="alert"]');
    await expect(problem).toHaveText("Couldn't start the Promote: the Promote App isn't connected on this server yet.");
    await expect(problem).toBeDisplayedInViewport();
    await dialog().$("button=Cancel").click();
  });

  it("shows the waiting release and its approval instead of the button once Promote is waiting", async () => {
    await mockHome({ counts: deaftlyCounts(true), releases: { releases: [promoteRelease("v1.17.0")] } });
    await browser.url(RELEASES);
    await environment().waitForExist();
    await expect(environment().$("button=Promote")).not.toBeExisting();
    await expect(environment().$("a*=Approve release")).toHaveAttribute(
      "href",
      "https://coraxia.example/approve?release=p1",
    );
    await expect(environment().$("a*=v1.17.0 is waiting to go to Production")).toHaveAttribute(
      "href",
      "/deaftly/releases/p1",
    );
    await expect(environment().$(".next")).toHaveText(expect.stringContaining("Waiting 1 hour"));
  });

  it("shows how a promotion is going instead of the button, and the button again once it has failed", async () => {
    const going = {
      ...promoteRelease("v1.17.0", null),
      state: "approved",
      outcome: null,
      decidedAt: new Date().toISOString(),
    };
    await mockHome({ counts: deaftlyCounts(), releases: { releases: [going] } });
    await browser
      .mock(api("/api/releases/p1/progress"))
      .then(mock => mock.respond({ release: going, step: "deploying" }, { statusCode: 200, fetchResponse: false }));
    await browser.url(RELEASES);
    await expect(environment().$(".steps .now")).toHaveText(expect.stringContaining("Deploying"));
    const [steps, column] = await browser.execute(() =>
      [".environments .steps", ".environments td.next"].map(
        selector => document.querySelector(selector)?.getBoundingClientRect().right,
      ),
    );
    expect(steps).toBeLessThanOrEqual(column);
    await expect(environment().$("button=Promote")).not.toBeExisting();
    await browser.mockRestoreAll();
    const failed = { ...going, outcome: "failed", endedAt: new Date().toISOString(), runUrl: "https://github.com/x" };
    await mockHome({ counts: deaftlyCounts(), releases: { releases: [failed] } });
    await browser.url(RELEASES);
    await expect(environment()).toHaveText(expect.stringContaining("v1.17.0 failed on its way to Production"));
    await expect(environment().$("button*=Dismiss")).toBeExisting();
    await expect(environment().$("button=Promote")).toBeExisting();
  });

  it("gives infrastructure, a part's second release and one that matches no part rows of their own", async () => {
    const other = (id, changes) => ({ ...promoteRelease("v1.17.0"), id, promoteTag: null, ref: id, ...changes });
    await mockHome({
      counts: deaftlyCounts(true),
      releases: {
        releases: [
          promoteRelease("v1.17.0"),
          other("v1.18.0", { createdAt: new Date().toISOString() }),
          other("v3.0.0", { environment: "infra", ref: "v3.0.0" }),
          other("v9.0.0", { repo: "oneloneraven/stray" }),
        ],
      },
    });
    await browser.url(RELEASES);
    await environment().waitForExist();
    const rows = await $$(".environments tbody tr").map(tr => tr.$("th").getText());
    expect(rows[0]).toBe("App");
    expect(rows.slice(1).sort()).toEqual(["App", "Infrastructure · App", "oneloneraven/stray"]);
    await expect($(".environments").$$("a*=Approve release")).toBeElementsArrayOfSize(4);
  });

  it("fits a phone without scrolling sideways, with full-width buttons", async () => {
    await mockHome({ counts: deaftlyCounts(true), releases: { releases: [promoteRelease("v1.17.0")] } });
    await browser.setViewport({ width: 360, height: 800 });
    try {
      await browser.url(RELEASES);
      const approve = environment().$("a*=Approve release");
      await approve.waitForExist();
      expect(await pageOverflow()).toBeLessThanOrEqual(0);
      expect((await sizeOf(approve)).width).toBeGreaterThan(280);
    } finally {
      await browser.setViewport({ width: 1280, height: 900 });
    }
  });

  it("keeps the button when the waiting Promote is for a different tag", async () => {
    await mockHome({ counts: deaftlyCounts(true), releases: { releases: [promoteRelease("v1.16.0")] } });
    await browser.url(RELEASES);
    await environment().waitForExist();
    await expect(environment().$("button=Promote")).toBeExisting();
    await expect(environment().$("a*=Approve release")).toBeExisting();
  });

  it("offers no button for a part Engage can't promote", async () => {
    const counts = deaftlyCounts();
    counts.byProduct.deaftly.signals.parts[0].promoteRepo = null;
    await mockHome({ counts });
    await browser.url(RELEASES);
    await environment().waitForExist();
    await expect(environment().$(".beta-version")).toBeExisting();
    await expect(environment().$("button")).not.toBeExisting();
  });

  describe("to the Alpha", () => {
    const ALPHA = `${PROMOTE}-alpha`;
    const alphaCounts = (beta = true, state = {}) => {
      const counts = deaftlyCounts(true);
      const [app] = counts.byProduct.deaftly.signals.parts;
      app.alpha = {
        repo: "oneloneraven/deaftly",
        version: beta ? "v1.17.0" : "v1.16.4",
        status: "none",
        testers: "v1.16.3",
        review: null,
        ...state,
      };
      if (!beta) {
        app.beta = null;
        app.production = { version: "v1.16.4", since: new Date(Date.now() - 86_400_000).toISOString() };
      }
      return counts;
    };

    it("offers Alpha and Production from one button, and says what Alpha changes where", async () => {
      const mock = await browser.mock(api(ALPHA), { method: "post" });
      await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202, fetchResponse: false });
      await mockHome({ counts: alphaCounts(), releases: { releases: [] } });
      await browser.url(RELEASES);
      await expect(environment().$$("button")).toBeElementsArrayOfSize(1);
      await environment().$("button=Promote").click();
      await expect(dialog().$("button=Release to Production")).toBeExisting();
      expect(await changes("alpha")).toEqual([
        "Google Play: Closed test (Alpha) track. Testers get it once Google has reviewed it.",
        "GitHub: No change. v1.17.0 stays a pre-release.",
        "Website: No change.",
      ]);
      expect(mock.calls).toHaveLength(0);
      await dialog().$("button=Release to Alpha").click();
      await browser.waitUntil(async () => mock.calls.length === 1);
      await expect(dialog()).not.toBeExisting();
    });

    it("sends a body, which Android needs, and says by the button that it's starting, in view on a phone", async () => {
      const script = await browser.addInitScript(alpha => {
        const read = window.fetch;
        window.fetch = async (path, options) => {
          if (options?.method === "POST") {
            document.body.dataset.sent = `${path} ${options.body}`;
            return new Promise(answer => {
              window.answerWith = (body, status) => answer(Response.json(body, { status }));
            });
          }
          const response = await read(path, options);
          if (path !== "/api/counts") return response;
          const counts = await response.json();
          counts.byProduct.deaftly.signals.parts.find(part => part.id === "app").alpha = alpha;
          return Response.json(counts);
        };
      }, alphaCounts().byProduct.deaftly.signals.parts[0].alpha);
      await browser.setViewport({ width: 375, height: 500 });
      try {
        await browser.url(RELEASES);
        await $("button=Promote").click();
        await dialog().$("button=Release to Alpha").click();
        const progress = dialog().$('[data-target="alpha"] [role="status"]');
        await expect(progress).toHaveText("Starting the release to Alpha…");
        await expect(progress).toBeDisplayedInViewport();
        await expect($("body")).toHaveAttribute("data-sent", `${ALPHA} {}`);
        await browser.execute(() => window.answerWith({ tag: "v1.17.0", started: false, release: null }, 200));
        await expect(dialog()).not.toBeExisting();
        const row = environment();
        await expect(starting()).toHaveText(expect.stringContaining("v1.17.0 to Alpha"));
        await expect(row).toBeDisplayedInViewport();
        await expect(row).toBeFocused();
        await browser.url(RELEASES);
        await $("button=Promote").click();
        await dialog().$("button=Release to Alpha").click();
        await dialog().$("button=Release to Production").click();
        await browser.execute(() => window.answerWith({ error: "promote-failed" }, 502));
        await expect(dialog().$('[role="alert"]')).toBeDisplayedInViewport();
      } finally {
        await script.remove();
        await browser.setViewport({ width: 1280, height: 900 });
      }
    });

    it("says it's starting until the release arrives, then offers Approve, without reloading", async () => {
      const mock = await browser.mock(api(ALPHA), { method: "post" });
      await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202, fetchResponse: false });
      const releases = await browser.mock(api("/api/releases?*"));
      await releases.respond({ releases: [] }, { statusCode: 200, fetchResponse: false });
      await browser.mock(api("/api/counts")).then(counts => counts.respond(alphaCounts()));
      await browser.url(RELEASES);
      await browser.execute(() => {
        window.sameLoad = true;
      });
      await environment().$("button=Promote").click();
      await dialog().$("button=Release to Alpha").click();
      await expect(starting()).toHaveText("v1.17.0 to Alpha\nStarting. Waiting for GitHub to ask for your approval.");
      await expect(environment().$("button=Promote")).not.toBeExisting();
      await expect($("#release-progress")).toHaveText(
        expect.stringContaining("v1.17.0 to Alpha: Starting. Waiting for GitHub to ask for your approval."),
      );
      await $(".cs-brand").click();
      await expect($("h1")).toHaveText("Home");
      await browser.back();
      await expect(starting()).toBeExisting();
      const alpha = { ...promoteRelease(null), ref: "v1.17.0", alphaTag: "v1.17.0" };
      await releases.respond({ releases: [alpha] }, { statusCode: 200, fetchResponse: false });
      await $('.environments tr[data-part="app"] a[href^="https://coraxia.example"]').waitForExist({ timeout: 8000 });
      await expect(starting()).not.toBeExisting();
      await expect(environment().$("a*=v1.17.0 is waiting to go to Alpha")).toBeExisting();
      expect(await browser.execute(() => window.sameLoad)).toBe(true);
    });

    it("links to the run when GitHub still hasn't asked after two minutes", async () => {
      const mock = await browser.mock(api(ALPHA), { method: "post" });
      await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202, fetchResponse: false });
      await mockHome({ counts: alphaCounts(), releases: { releases: [] } });
      await browser.url(RELEASES);
      await environment().$("button=Promote").click();
      await dialog().$("button=Release to Alpha").click();
      await expect(starting()).toBeExisting();
      await browser.execute(() => {
        const now = Date.now;
        Date.now = () => now() + 3 * 60_000;
      });
      const run = $('.environments tr[data-part="app"] .starting a');
      await run.waitForExist({ timeout: 8000 });
      await expect(run).toHaveAttribute(
        "href",
        "https://github.com/oneloneraven/deaftly/actions/workflows/promote-alpha.yml",
      );
      await expect(run).toHaveAttribute("rel", "noopener noreferrer");
      await expect(starting()).toHaveText(expect.stringContaining("GitHub hasn't asked for your approval yet."));
      await expect(environment().$("button=Promote")).not.toBeExisting();
    });

    it("offers only Alpha, and names the version, when no beta is ahead of production", async () => {
      await mockHome({ counts: alphaCounts(false), releases: { releases: [] } });
      await browser.url(RELEASES);
      await expect(environment().$(".next")).toHaveText(expect.stringContaining("None"));
      await expect(environment().$(".next")).toHaveText(expect.stringContaining("v1.16.4 can go to Alpha"));
      await environment().$("button=Promote").click();
      await expect(dialog().$("h2")).toHaveText("Promote v1.16.4");
      await expect(dialog().$("button=Release to Production")).not.toBeExisting();
      expect(await changes("alpha")).toContain("GitHub: No change. v1.16.4 stays the latest release.");
    });

    it("warns before Production when testers haven't had the version, and needs a tick", async () => {
      const mock = await browser.mock(api(PROMOTE), { method: "post" });
      await mock.respond({ tag: "v1.17.0", started: true, release: null }, { statusCode: 202, fetchResponse: false });
      await mockHome({ counts: alphaCounts(), releases: { releases: [] } });
      await browser.url(RELEASES);
      await environment().$("button=Promote").click();
      await expect(dialog().$('[data-target="alpha"] .promote-state')).toHaveText("Testers have v1.16.3.");
      await expect(dialog().$('[data-target="production"] .promote-state')).toHaveText(
        "v1.17.0 hasn't been to Alpha, so no tester has had it.",
      );
      await dialog().$("button=Release to Production").click();
      await expect(dialog().$("h2")).toHaveText("Release v1.17.0 to Production without testing it in Alpha?");
      await expect(dialog().$("button=Release to Production")).toBeDisabled();
      await dialog().$("button=Back").click();
      await expect(dialog().$("button=Release to Alpha")).toBeExisting();
      await dialog().$("button=Release to Production").click();
      await dialog().$('input[type="checkbox"]').click();
      expect(mock.calls).toHaveLength(0);
      await browser.execute(() => {
        window.sentBodies = [];
        const send = window.fetch;
        window.fetch = (url, init) => {
          if (init?.method === "POST") window.sentBodies.push(init.body);
          return send(url, init);
        };
      });
      await dialog().$("button=Release to Production").click();
      await browser.waitUntil(async () => mock.calls.length === 1);
      await expect(dialog()).not.toBeExisting();
      expect(await browser.execute(() => window.sentBodies)).toEqual(['{"skipAlpha":true}']);
    });

    it("doesn't offer Alpha for a version testers have, or while Google is reviewing one", async () => {
      await browser.url(RELEASES);
      await environment().$("button=Promote").click();
      await expect(dialog().$('[data-target="alpha"] .promote-state')).toHaveText("Testers already have v1.17.0.");
      await expect(dialog().$("button=Release to Alpha")).not.toBeExisting();
      await browser.keys("Escape");
      const review = { status: "in-review", review: "v1.16.4" };
      await mockHome({ counts: alphaCounts(false, review), releases: { releases: [] } });
      await browser.url(RELEASES);
      await environment().waitForExist();
      await expect(environment().$("button")).not.toBeExisting();
      await expect(environment().$(".next")).toHaveText(expect.stringContaining("v1.16.4 in review for Alpha"));
    });

    it("says an Alpha is where it's going while one waits", async () => {
      const alpha = { ...promoteRelease(null), ref: "v1.17.0", alphaTag: "v1.17.0" };
      await mockHome({ counts: alphaCounts(), releases: { releases: [alpha] } });
      await browser.url(RELEASES);
      await environment().waitForExist();
      await expect(environment().$("button=Promote")).not.toBeExisting();
      await expect(environment().$("a*=v1.17.0 is waiting to go to Alpha")).toHaveAttribute(
        "href",
        "/deaftly/releases/p1",
      );
      await expect(environment().$("a*=Approve release")).toHaveAttribute(
        "href",
        "https://coraxia.example/approve?release=p1",
      );
    });
  });

  it("gives each part of a product its own section, with what testers have under the pre-release", async () => {
    await browser.url("/deaftly");
    const app = panelOf("part-app");
    await app.waitForExist();
    await expect(app.$("h2")).toHaveText("Android app");
    await expect(app.$("dt=Pre-release").nextElement()).toHaveText(
      expect.stringContaining("Alpha: Testers already have v1.17.0."),
    );
    const website = panelOf("part-website");
    await expect(website.$("h2")).toHaveText("Website");
    await expect(website.$("button=Promote")).not.toBeExisting();
    await expect(website).not.toHaveText(expect.stringContaining("v1.17.0"));
  });

  it("shows the same version in the product's overview, leading to Releases", async () => {
    await mockHome({ counts: deaftlyCounts(true), releases: { releases: [promoteRelease("v1.17.0")] } });
    await browser.url("/deaftly");
    const line = panelOf("part-app");
    await line.waitForExist();
    await expect(line.$(".beta-version")).toHaveText("v1.17.0");
    await expect(line).toHaveText(expect.stringContaining("7 releases, 3 days ahead of production"));
    await expect(line.$("dt=Pre-release").nextElement().$("a")).toHaveAttribute("href", RELEASES);
    await expect(line.$("button")).not.toBeExisting();
  });
});

describe("on a phone", () => {
  const list = () => $("nav[aria-label=Main]");
  const sheet = () => $("dialog.sheet");
  const menu = () => $("button[aria-label=Menu]");

  before(() => browser.setViewport({ width: 360, height: 800 }));
  after(() => browser.setViewport({ width: 1280, height: 900 }));

  it("opens the list of products from the menu, and closes it again or on choosing one", async () => {
    await browser.url("/");
    await postRow("cl").waitForDisplayed();
    await expect(list()).not.toBeDisplayed();
    await expect(menu()).toHaveAttribute("aria-expanded", "false");
    await menu().click();
    await expect(menu()).toHaveAttribute("aria-expanded", "true");
    await expect(list().$('.cs-nav-row a[href="/deaftly"]')).toBeDisplayed();
    await expect($("main")).not.toBeDisplayed();
    await menu().click();
    await expect($("main")).toBeDisplayed();
    await expect(list()).not.toBeDisplayed();
    await menu().click();
    await list().$('.cs-nav-row a[href="/deaftly"]').click();
    await expect($("h1")).toHaveText("Deaftly\nOverview");
    await expect(list()).not.toBeDisplayed();
    await expect(menu()).toHaveAttribute("aria-expanded", "false");
    await menu().click();
    await list().$('.cs-nav-row a[href="/deaftly"]').click();
    await expect(list()).not.toBeDisplayed();
    await expect($("h1")).toBeDisplayed();
  });

  it("comes back to Home from Engage's name, closing the menu", async () => {
    await browser.url("/deaftly");
    await menu().click();
    await expect(list()).toBeDisplayed();
    await expect($(".cs-home")).not.toHaveAttribute("aria-current");
    await $(".cs-home").click();
    await expect(list()).not.toBeDisplayed();
    await expect(postRow("cl")).toBeDisplayed();
    await expect($(".cs-home")).toHaveAttribute("aria-current", "page");
    expect(new URL(await browser.getUrl()).pathname).toBe("/");
  });

  it("opens a page at its top with the focus in it, however far down the list was", async () => {
    await browser.setViewport({ width: 360, height: 320 });
    try {
      await browser.url("/");
      await menu().click();
      const last = list().$('a[href="/other-repositories"]');
      await last.waitForExist();
      await browser.waitUntil(() =>
        browser.execute(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          return window.scrollY > 0;
        }),
      );
      await last.click();
      await expect($("h1")).toHaveText("Other repositories");
      expect(await browser.execute(() => window.scrollY)).toBe(0);
      await expect($("main")).toBeFocused();
    } finally {
      await browser.setViewport({ width: 360, height: 800 });
    }
  });

  it("shows a product's pages from its chevron without leaving the menu, keeping the focus", async () => {
    await browser.url("/");
    const toggle = $("#nav-toggle-deaftly");
    await menu().click();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toBeFocused();
    await expect($('nav[aria-label=Main] a[href="/deaftly/testers"]')).toBeDisplayed();
    expect(new URL(await browser.getUrl()).pathname).toBe("/");
    expect(await pageOverflow()).toBeLessThanOrEqual(0);
    await toggle.click();
    await expect($("#nav-pages-deaftly")).not.toBeDisplayed();
    await toggle.click();
    await $('nav[aria-label=Main] a[href="/deaftly/testers"]').click();
    await expect($("h1")).toHaveText("Deaftly\nTesters");
  });

  it("gives the menu button the same edges as the product icons under it, with a 44px target", async () => {
    await browser.setViewport({ width: 375, height: 800 });
    try {
      await browser.url("/");
      await menu().click();
      await $(".cs-nav-branch[data-product=cl] img.product-icon").waitForDisplayed();
      const found = await browser.execute(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const button = box(".cs-menu");
        const icon = box(".cs-nav-branch .product-icon");
        const name = box(".cs-home");
        const x = button.left + button.width / 2;
        const y = button.top + button.height / 2;
        const hits = [
          [x - 21, y],
          [x + 21, y],
          [x, y - 21],
          [x, y + 21],
        ].every(([left, top]) => document.elementFromPoint(left, top)?.closest(".cs-menu"));
        const bar = box(".cs-topbar");
        return {
          button: [button.left, button.width, button.height],
          icon: [icon.left, icon.width, icon.height],
          hits,
          clear: name.left >= button.right + 2,
          offCentre: Math.abs(y - (bar.top + bar.height / 2)),
        };
      });
      console.log("menu", JSON.stringify(found));
      expect(found.button).toEqual(found.icon);
      expect(found.hits).toBe(true);
      expect(found.clear).toBe(true);
      expect(found.offCentre).toBeLessThanOrEqual(1);
    } finally {
      await browser.setViewport({ width: 360, height: 800 });
    }
  });

  it("tops the title's expander with the top baseline of the product's name", async () => {
    try {
      for (const [width, path] of [
        [320, "/climbing-logbook/releases"],
        [375, "/climbing-logbook/releases"],
        [375, "/deaftly/testers"],
      ]) {
        await browser.setViewport({ width, height: 800 });
        await browser.url(path);
        await $("button.page-picker").waitForExist();
        const found = await browser.execute(async () => {
          await document.fonts.ready;
          const name = document.querySelector(".page-name h1 > span:last-child");
          const circle = document.querySelector(".page-picker .cs-expand").getBoundingClientRect();
          const probe = document.createElement("span");
          probe.style.display = "inline-block";
          name.prepend(probe);
          const context = document.createElement("canvas").getContext("2d");
          context.font = getComputedStyle(name).font;
          const ascent = (/** @type {CanvasTextBaseline} */ baseline) => {
            context.textBaseline = baseline;
            return context.measureText("H").actualBoundingBoxAscent;
          };
          const top = probe.getBoundingClientRect().bottom - (ascent("alphabetic") - ascent("top"));
          probe.remove();
          const words = document.createRange();
          words.selectNodeContents(name.firstChild);
          const first = words.getClientRects()[0];
          const page = document.createRange();
          page.selectNodeContents(name.querySelector(".title-page"));
          const under = page.getBoundingClientRect();
          return {
            off: circle.top - top,
            clear: circle.left >= under.right || circle.bottom <= under.top,
            gap: circle.left - first.right,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            // The button's ::after covers the whole title, so the title's height is its touch target's.
            target: document.querySelector(".page-name").getBoundingClientRect().height,
          };
        });
        expect(Math.abs(found.off)).toBeLessThanOrEqual(1);
        expect(found.clear).toBe(true);
        expect(found.gap).toBeGreaterThanOrEqual(0);
        expect(found.gap).toBeLessThanOrEqual(12);
        expect(found.overflow).toBeLessThanOrEqual(0);
        expect(found.target).toBeGreaterThanOrEqual(44);
      }
    } finally {
      await browser.setViewport({ width: 360, height: 800 });
    }
  });

  it("shows the list beside Home when the window widens, without a reload", async () => {
    await browser.url("/");
    await browser.execute(() => {
      window.sameLoad = true;
    });
    await browser.setViewport({ width: 800, height: 800 });
    await expect(postRow("cl")).toBeDisplayed();
    await expect(list()).toBeDisplayed();
    await browser.setViewport({ width: 360, height: 800 });
    await expect(postRow("cl")).toBeDisplayed();
    await expect(list()).not.toBeDisplayed();
    expect(await browser.execute(() => window.sameLoad)).toBe(true);
  });

  it("says what went wrong when Home can't load", async () => {
    const mock = await browser.mock(api("/api/counts"));
    await mock.respond({ error: "internal" }, { statusCode: 500 });
    await browser.url("/");
    await expect($("main [role=alert]")).toBeDisplayed();
    await mock.restore();
  });

  it("opens the product's other pages from the page's title", async () => {
    await browser.url("/climbing-logbook");
    const title = $("button.page-picker");
    await title.waitForExist();
    const covers = await browser.execute(
      (button, heading) => {
        const { left, top, width, height } = heading.getBoundingClientRect();
        return document.elementFromPoint(left + width / 2, top + height / 2) === button;
      },
      await title,
      await $("h1"),
    );
    expect(covers).toBe(true);
    await title.click();
    await expect(sheet()).toBeDisplayed();
    await expect(sheet().$('a[href="/climbing-logbook"]')).toHaveAttribute("aria-current", "page");
    await browser.keys("Escape");
    await expect(sheet()).not.toBeExisting();
    await expect(title).toBeFocused();
    await title.click();
    await sheet().$('a[href="/climbing-logbook/health"]').click();
    await expect($("h1")).toHaveText("Climbing Logbook\nHealth");
    await expect(sheet()).not.toBeExisting();
    await expect($("button.page-picker")).toBeFocused();
  });

  it("replies from a box docked at the bottom", async () => {
    const replies = await browser.mock(api("/api/items/*/replies"), { method: "post" });
    replies.respond({ error: "send-failed" }, { statusCode: 502, fetchResponse: false });
    await openItem(ids().email);
    await expect($("#reply-text")).toBeDisplayedInViewport();
    await $("#reply-text").setValue("Yes, it does.");
    await $("button=Send reply").click();
    await expect($('[aria-label="Reply"] [role=alert]')).toHaveText(expect.stringContaining("Couldn't send the reply"));
    await expect($("#reply-text")).toHaveValue("Yes, it does.");
    await expect($("button=Send reply")).toBeDisplayedInViewport();
  });

  it("starts in the reply box from Home's Reply button", async () => {
    await browser.url(`${CL_INBOX}/${ids().email}?reply`);
    await expect($("#reply-text")).toBeFocused();
  });

  it("has the product's own links in the sheet", async () => {
    await openItem(ids().noEmail);
    await expect($(".product-admin")).not.toBeDisplayed();
    await toolbarButton("More actions").click();
    await expect(sheet().$("a*=Open this user in Climbing Logbook admin")).toHaveAttribute(
      "href",
      "https://admin.climbinglogbook.com/users?q=alex_c",
    );
  });

  it("has no reply box when there's no address to reply to", async () => {
    await openItem(ids().noEmail);
    await expect($("#reply-text")).not.toBeDisplayed();
  });

  it("gives a message the whole screen, with Back, Archive, Star and a sheet of the rest along the top", async () => {
    await openItem(ids().email);
    await expect($(".cs-topbar")).not.toBeDisplayed();
    await expect($("h1")).not.toBeDisplayed();
    await expect($(".message-bar").$("a=Back to the inbox")).toBeDisplayed();
    await expect(toolbarButton("Archive")).toBeDisplayed();
    await expect(toolbarButton("Star")).toBeDisplayed();
    await expect(toolbarButton("Quote")).not.toBeDisplayed();
    await toolbarButton("More actions").click();
    const names = await sheet()
      .$$(".sheet-list > *")
      .map(control => control.getText());
    expect(names).toEqual(["Create GitHub issue", "Quote", "No consent to quote.", "Delete"]);
    await expect(sheet().$("button=Quote")).toBeDisabled();
    await sheet().$("button=Delete").click();
    await expect(sheet()).not.toBeExisting();
    await expect($(".toolbar").$("button=Delete for good")).toBeDisplayed();
    await $(".toolbar").$("button=Keep it").click();
    await toolbarButton("More actions").click();
    await sheet().$("button=Create GitHub issue").click();
    await expect($("#draft-title")).toBeDisplayed();
    await $(".message-bar").$("a=Back to the inbox").click();
    await expect($(".cs-topbar")).toBeDisplayed();
  });

  it("docks Approve and Reject at the bottom", async () => {
    const mock = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/approve`), { method: "post" });
    await mock.respond({ error: "release-not-approved-in-coraxia" }, { statusCode: 409 });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await expect(decide().$("a=Approve in Coraxia")).toBeDisplayedInViewport();
    await expect(decide().$("button=Reject")).toBeDisplayedInViewport();
    await decide().$("button=Reject").click();
    await expect(decide().$("button=Reject release")).toBeDisplayedInViewport();
    await decide().$("button=Keep it waiting").click();
    await expect(decide().$("button=Reject")).toBeDisplayedInViewport();
  });

  it("stacks tables, scrolls nothing sideways and keeps every control at least 44px", async () => {
    for (const path of [
      "/",
      "/climbing-logbook",
      CL_INBOX,
      "/climbing-logbook/releases",
      `/climbing-logbook/releases/${SHARED_RELEASE}`,
      "/climbing-logbook/health",
      "/climbing-logbook/usage",
      "/climbing-logbook/climbs",
      "/deaftly/testers",
      "/core/repositories",
      "/other-repositories",
      "/settings",
      `${CL_INBOX}/${ids().email}`,
    ]) {
      await browser.url(path);
      await $(path === "/" ? ".summary" : "h1").waitForExist();
      await browser.waitUntil(
        () =>
          browser.execute(() => ![...document.querySelectorAll("main [role=status]")].some(el => el.checkVisibility())),
        { timeoutMsg: `${path} is still loading` },
      );
      const found = await browser.execute(() => {
        const shown = el => el.checkVisibility() && !el.closest(".visually-hidden, .skip");
        return {
          sideways: [...document.querySelectorAll("html, .cs-scroll")]
            .filter(el => shown(el) && el.scrollWidth > el.clientWidth)
            .map(el => el.className || el.tagName),
          small: [
            ...document.querySelectorAll(
              "button:not(.cs-menu, .page-picker), .cs-button, .cs-nav-item, .cs-home, select, input[type=search]",
            ),
          ]
            .filter(el => shown(el) && el.getBoundingClientRect().height < 44)
            .map(el => el.textContent || el.id),
        };
      });
      expect({ path, ...found }).toEqual({ path, sideways: [], small: [] });
    }
  });

  it("brings the reason into view when a rejection fails", async () => {
    const mock = await browser.mock(api(`/api/releases/${SHARED_RELEASE}/reject`), { method: "post" });
    await mock.respond({ error: "callback-failed" }, { statusCode: 502 });
    await browser.url(`/climbing-logbook/releases/${SHARED_RELEASE}`);
    await decide().$("button=Reject").click();
    await browser.execute(() => window.scrollTo(0, 0));
    await decide().$("button=Reject release").click();
    await expect($("main [role=alert]")).toBeDisplayedInViewport();
  });

  it("keeps repository names whole in a stacked table", async () => {
    const decided = { ...releaseDetail("approved").release, outcome: "live" };
    await browser.mock(api("/api/releases*")).then(mock => mock.respond({ releases: [decided] }));
    await browser.url("/climbing-logbook/releases");
    const cell = $('[aria-labelledby="history-title"] td[data-label="Repository"]');
    await cell.waitForExist();
    const lines = await browser.execute(
      el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      },
      await cell,
    );
    await browser.mockRestoreAll();
    expect(lines).toBe(1);
  });
});

describe("on a touchscreen", () => {
  /** Sends a Chrome DevTools command, which WebdriverIO reaches only through chromedriver's own endpoint. */
  async function cdp(command, params) {
    const { hostname, port, path = "/" } = browser.options;
    const base = `http://${hostname}:${port}${path === "/" ? "" : path}`;
    const response = await fetch(`${base}/session/${browser.sessionId}/goog/cdp/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cmd: command, params }),
    });
    if (!response.ok) throw new Error(`${command} failed with ${response.status}`);
  }

  before(function () {
    if (browser.capabilities.browserName !== "chrome") this.skip();
  });

  afterEach(async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    await browser.setViewport({ width: 1280, height: 900 });
  });

  it("leaves a cell of the Releases table as it was when it's tapped", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await browser.setViewport({ width: 375, height: 800 });
    await browser.url("/climbing-logbook/releases");
    const cell = $(".environments tbody tr:first-child td:nth-child(2)");
    await cell.waitForExist();
    const element = await cell;
    expect(await browser.execute(() => matchMedia("(hover: none)").matches)).toBe(true);
    const background = () => browser.execute(el => getComputedStyle(el).backgroundColor, element);
    const before = await background();
    await cell.moveTo();
    expect(await browser.execute(el => el.matches(":hover"), element)).toBe(true);
    expect(await background()).toBe(before);
  });
});
