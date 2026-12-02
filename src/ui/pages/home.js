import { getCounts, listItems, listReleases } from "../api.js";
import { failure, h, icon, link, loading, replace } from "../dom.js";
import {
  betaText,
  changeText,
  checksFailing,
  formatCount,
  formatDay,
  formatToday,
  healthWord,
  agoText,
  itemTitle,
  kindLabel,
  splitText,
  waitedFor,
} from "../format.js";
import { sparkline } from "../sparkline.js";

const REPLY_ICON = ["M9 14 4 9l5-5", "M4 9h10a6 6 0 0 1 6 6v5"];
const RELEASE_ICON = ["M12 3v12", "m8 11 4 4 4-4", "M4 17v3h16v-3"];
const HEALTH_ICON = ["M3 12h4l3-8 4 16 3-8h4"];
const REPO_ICON = [
  "M6 3v12",
  "M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M18 9a9 9 0 0 1-9 9",
];
const UNHEALTHY = ["failing", "degraded"];
const OWED_SHOWN = 3;

/**
 * @typedef {import("../api.js").ProductCounts} ProductCounts
 * @typedef {import("../api.js").ItemSummary} ItemSummary
 * @typedef {import("../api.js").Release} Release
 */

/**
 * @param {ItemSummary} item
 * @param {string} inbox the product's inbox path
 */
function owedRow(item, inbox) {
  const href = `${inbox}/${encodeURIComponent(item.id)}`;
  const title = itemTitle(item);
  return h(
    "li",
    { class: "queue-row" },
    h("span", { class: "tile" }, icon(...REPLY_ICON)),
    h(
      "div",
      { class: "grow" },
      link(href, title),
      h("p", { class: "muted" }, `${kindLabel(item.kind)}. You owe a reply.`),
    ),
    h(
      "a",
      { class: "button primary", href: `${href}?reply`, "data-link": "" },
      "Reply",
      h("span", { class: "visually-hidden" }, ` to ${title}`),
    ),
  );
}

/**
 * @param {Release} release
 * @param {string} releases the product's releases path
 */
function releaseRow(release, releases) {
  const href = `${releases}/${encodeURIComponent(release.id)}`;
  const title = `${release.ref ?? release.sha.slice(0, 7)} is waiting to go to ${release.environment}`;
  return h(
    "li",
    { class: "queue-row release-row" },
    h("span", { class: "tile" }, icon(...RELEASE_ICON)),
    h(
      "div",
      { class: "grow" },
      link(href, title),
      h("p", { class: "muted" }, `${release.repo}. Waiting ${waitedFor(release.createdAt)}.`),
    ),
    h("div", { class: "buttons" }, h("a", { class: "button", href, "data-link": "" }, "Review")),
  );
}

/** @param {import("../api.js").FailingRepository} repository */
function repositoryRow(repository) {
  const href = `/repositories#${repository.repo}`;
  const title = `${repository.name} has ${checksFailing(repository.failing)}`;
  return h(
    "li",
    { class: "queue-row repository-row" },
    h("span", { class: "tile" }, icon(...REPO_ICON)),
    h(
      "div",
      { class: "grow" },
      link(href, title),
      h(
        "p",
        { class: "muted" },
        repository.stale
          ? "Guardian reports it failing. Last checked over 36 hours ago."
          : "Guardian reports it failing.",
      ),
    ),
    h(
      "a",
      { class: "button", href, "data-link": "" },
      "Review",
      h("span", { class: "visually-hidden" }, ` ${repository.name}`),
    ),
  );
}

/** @param {ProductCounts} product */
function healthRow(product) {
  const health = /** @type {import("../api.js").Signals} */ (product.signals).health;
  return h(
    "li",
    { class: "queue-row health-row" },
    h("span", { class: "tile" }, icon(...HEALTH_ICON)),
    h(
      "div",
      { class: "grow" },
      h("p", { class: "row-title" }, `${product.name} is ${health.status}`),
      health.reason && h("p", { class: "muted" }, health.reason),
    ),
    health.link &&
      h(
        "a",
        { class: "button", href: health.link, target: "_blank", rel: "noopener noreferrer" },
        "Open in Better Stack",
        h("span", { class: "visually-hidden" }, ` for ${product.name}`),
      ),
  );
}

/** @param {import("../api.js").HealthSignal} health */
const healthPill = health =>
  h(
    "span",
    { class: "health-pill", "data-health": health.status },
    h("span", { class: "dot", "aria-hidden": "true" }),
    healthWord(health.status),
  );

const DOTS = {
  degraded: " cs-dot-attention",
  failing: " cs-dot-danger",
  unmonitored: " cs-dot-muted",
  unknown: " cs-dot-muted",
};

/** @param {import("../api.js").HealthSignal} health */
const statusPill = health =>
  h(
    "span",
    { class: "cs-pill", "data-health": health.status },
    h("span", {
      class: `cs-dot${DOTS[/** @type {keyof typeof DOTS} */ (health.status)] ?? ""}`,
      "aria-hidden": "true",
    }),
    healthWord(health.status),
  );

/** @param {import("../api.js").EngagementSignal} engagement */
export function engagementBlock(engagement) {
  const change = changeText(engagement.change);
  return h(
    "div",
    { class: "engagement" },
    h(
      "p",
      { class: "metric" },
      h("span", { class: "numeral" }, engagement.value === null ? "No data yet" : formatCount(engagement.value)),
      h("span", { class: "muted" }, engagement.label),
    ),
    sparkline(
      engagement.series.map(point => point.value),
      engagement.label,
    ),
    change && h("p", { class: "change muted" }, change),
  );
}

/**
 * One product's card: what needs you on the left, how it's doing on the right.
 * @param {string} slug
 * @param {ProductCounts} product
 * @param {{ owed: ItemSummary[], releases: Release[] }} needs
 */
export function productCard(slug, product, needs) {
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const inbox = `${hub}/inbox`;
  const signals = product.signals;
  const latest = product.latestRelease;
  const health = signals?.health;
  const unhealthy = UNHEALTHY.includes(health?.status ?? "");
  const rows = [
    unhealthy && healthRow(product),
    ...needs.releases.map(release => releaseRow(release, `${hub}/releases`)),
    ...(product.repositoriesFailing ?? []).map(repositoryRow),
    ...needs.owed.slice(0, OWED_SHOWN).map(item => owedRow(item, inbox)),
  ].filter(Boolean);
  const titleId = `product-${slug}`;
  return h(
    "li",
    null,
    h(
      "article",
      {
        class: `card hub-card${rows.length ? " needs" : ""}`,
        "data-product": slug,
        "data-colour": product.colour ?? "",
        "aria-labelledby": titleId,
      },
      h(
        "div",
        { class: "card-head" },
        h(
          "h2",
          { class: "product-name", id: titleId },
          h("span", { class: "swatch", "aria-hidden": "true" }),
          link(hub, product.name),
        ),
        health && healthPill(health),
      ),
      h(
        "div",
        { class: "hub-cols" },
        h(
          "section",
          { class: "hub-needs", "aria-label": `${product.name}: needs you` },
          h("h3", { class: "col-title" }, "Needs you"),
          rows.length ? h("ul", { class: "queue" }, rows) : h("p", { class: "quiet" }, "Nothing needs you here."),
          (product.replyOwed ?? 0) > Math.min(needs.owed.length, OWED_SHOWN) &&
            h("p", null, link(`${inbox}?state=reply-owed`, `See all ${product.replyOwed} replies owed in the inbox`)),
          h(
            "ul",
            { class: "chips", "aria-label": `${product.name} messages` },
            h("li", null, link(`${inbox}?state=new`, `${product.new} new`)),
            h("li", null, link(`${inbox}?state=open`, `${product.open} open`)),
          ),
        ),
        h(
          "section",
          { class: "hub-doing", "aria-label": `${product.name}: how it's doing` },
          h("h3", { class: "col-title" }, "How it's doing"),
          signals?.engagement
            ? engagementBlock(signals.engagement)
            : h("p", { class: "quiet" }, "No usage figures yet."),
          health?.reason && !unhealthy && h("p", { class: "health-reason muted" }, health.reason),
          signals?.beta &&
            h(
              "p",
              null,
              h("span", { class: `beta-badge${signals.beta.amber ? " amber" : ""}` }, betaText(signals.beta)),
            ),
          latest &&
            h(
              "p",
              { class: "latest-release" },
              "Latest release: ",
              link(
                `${hub}/releases/${encodeURIComponent(latest.id)}`,
                `${latest.ref ?? latest.sha.slice(0, 7)} to ${latest.environment}`,
              ),
              `, ${formatDay(latest.at)}.`,
            ),
        ),
      ),
    ),
  );
}

/**
 * Every product with what needs you, for the hub and each product's overview.
 * @returns {Promise<{ counts: import("../api.js").Counts, products: { slug: string, product: ProductCounts, needs: { owed: ItemSummary[], releases: Release[] }, count: number }[] }>}
 */
export async function loadHub() {
  const [counts, owed, waiting] = await Promise.all([
    getCounts(),
    listItems({ state: "reply-owed" }),
    listReleases({ state: "pending" }),
  ]);
  const products = Object.entries(counts.byProduct).map(([slug, product]) => {
    const needs = {
      owed: owed.items.filter(item => item.product === slug),
      releases: waiting.releases.filter(release => release.product === slug),
    };
    const unhealthy = UNHEALTHY.includes(product.signals?.health.status ?? "") ? 1 : 0;
    return {
      slug,
      product,
      needs,
      count: unhealthy + needs.releases.length + (product.replyOwed ?? 0) + (product.repositoriesFailing?.length ?? 0),
    };
  });
  return { counts, products };
}

const COLUMNS = 5;

/**
 * @param {string} name
 * @param {string} href
 * @param {string | null | undefined} colour
 */
const productCell = (name, href, colour) =>
  h(
    "td",
    null,
    h(
      "span",
      { class: "product-cell" },
      h("span", { class: "cs-swatch", "data-colour": colour ?? "", "aria-hidden": "true" }),
      link(href, name),
    ),
  );

const BLANK = "–";

/**
 * @typedef {import("../dom.js").Child} Child
 * @typedef {{ kind: string, slug: string, product: HTMLElement, what: Child, detail: string, waiting: string | null, actions: Child[] }} NeedRow
 */

/** @param {NeedRow} row */
const needRow = row =>
  h(
    "tr",
    { "data-kind": row.kind, "data-product": row.slug },
    row.product,
    h("td", { class: "what cs-truncate" }, row.what),
    h("td", { class: "cs-truncate muted" }, row.detail),
    h("td", { class: "cs-num muted" }, row.waiting ?? BLANK),
    h("td", { class: "cs-actions" }, h("span", { class: "row-actions" }, row.actions)),
  );

/**
 * @param {string} href
 * @param {string} label
 * @param {string} [about] read out after the label, to tell identical buttons apart
 * @param {string} [extra]
 */
const action = (href, label, about, extra = "") =>
  h(
    "a",
    { class: `cs-button cs-small${extra}`, href, "data-link": "" },
    label,
    about && h("span", { class: "visually-hidden" }, ` ${about}`),
  );

/**
 * What needs you, most urgent first: a product that is failing, a release waiting, a repository Guardian reports
 * failing, then the replies owed, oldest first.
 * @param {Awaited<ReturnType<typeof loadHub>>["products"]} products
 * @param {import("../api.js").FailingRepository[]} unowned
 */
function needRows(products, unowned) {
  /** @type {NeedRow[]} */
  const health = [];
  /** @type {NeedRow[]} */
  const releases = [];
  /** @type {NeedRow[]} */
  const repositories = [];
  /** @type {NeedRow[]} */
  const replies = [];
  const repository = (
    /** @type {import("../api.js").FailingRepository} */ failing,
    /** @type {string} */ slug,
    /** @type {HTMLElement} */ product,
  ) => {
    const href = `/repositories#${failing.repo}`;
    const title = `${failing.name} has ${checksFailing(failing.failing)}`;
    repositories.push({
      kind: "repository",
      slug,
      product,
      what: link(href, title),
      detail: failing.stale
        ? "Guardian reports it failing. Last checked over 36 hours ago."
        : "Guardian reports it failing.",
      waiting: null,
      actions: [action(href, "Review", failing.name)],
    });
  };
  for (const { slug, product, needs } of products) {
    const hub = `/${encodeURIComponent(product.route ?? slug)}`;
    const cell = () => productCell(product.name, hub, product.colour);
    const signal = product.signals?.health;
    if (signal && UNHEALTHY.includes(signal.status))
      health.push({
        kind: "health",
        slug,
        product: cell(),
        what: h("span", null, `${product.name} is ${signal.status}`),
        detail: signal.reason ?? "",
        waiting: null,
        actions: [
          signal.link &&
            h(
              "a",
              { class: "cs-button cs-small", href: signal.link, target: "_blank", rel: "noopener noreferrer" },
              "Open in Better Stack",
              h("span", { class: "visually-hidden" }, ` for ${product.name}`),
            ),
        ],
      });
    for (const release of [...needs.releases].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const href = `${hub}/releases/${encodeURIComponent(release.id)}`;
      const title = `${release.ref ?? release.sha.slice(0, 7)} is waiting to go to ${release.environment}`;
      const approve = release.approveUrl;
      releases.push({
        kind: "release",
        slug,
        product: cell(),
        what: link(href, title),
        detail: release.repo,
        waiting: waitedFor(release.createdAt),
        actions: [
          action(href, "Review", release.ref ?? release.sha.slice(0, 7)),
          approve &&
            h(
              "a",
              { class: "cs-button cs-small cs-attention", href: approve },
              "Approve release",
              h("span", { class: "visually-hidden" }, ` ${release.ref ?? release.sha.slice(0, 7)}`),
            ),
        ],
      });
    }
    for (const failing of product.repositoriesFailing ?? []) repository(failing, slug, cell());
    const owed = [...needs.owed].sort((a, b) => (a.replyOwedAt ?? "").localeCompare(b.replyOwedAt ?? ""));
    for (const item of owed.slice(0, OWED_SHOWN)) {
      const href = `${hub}/inbox/${encodeURIComponent(item.id)}`;
      const title = itemTitle(item);
      replies.push({
        kind: "reply",
        slug,
        product: cell(),
        what: link(href, title),
        detail: `${kindLabel(item.kind)}. You owe a reply.`,
        waiting: item.replyOwedAt ? waitedFor(item.replyOwedAt) : null,
        actions: [action(`${href}?reply`, "Reply", `to ${title}`)],
      });
    }
    const hidden = (product.replyOwed ?? 0) - Math.min(owed.length, OWED_SHOWN);
    if (hidden > 0)
      replies.push({
        kind: "more",
        slug,
        product: cell(),
        what: link(`${hub}/inbox?state=reply-owed`, `See all ${product.replyOwed} replies owed in the inbox`),
        detail: "",
        waiting: null,
        actions: [],
      });
  }
  for (const failing of unowned)
    repository(failing, "repositories", productCell("Repositories", "/repositories", null));
  return [...health, ...releases, ...repositories, ...replies].map(needRow);
}

/**
 * @param {string} label
 * @param {string | number} value
 * @param {string} note
 * @param {boolean} [attention]
 */
const statTile = (label, value, note, attention = false) =>
  h(
    "div",
    { class: `cs-stat${attention ? " cs-attention" : ""}` },
    h("span", { class: "cs-stat-label" }, label),
    h("span", { class: "cs-stat-value" }, String(value)),
    h("span", { class: "cs-stat-note" }, note),
  );

/**
 * @param {string} id
 * @param {string} title
 * @param {string | null} meta
 * @param {boolean} rule
 * @param {HTMLElement} table
 */
const panel = (id, title, meta, rule, table) =>
  h(
    "section",
    { class: "cs-panel", "aria-labelledby": id },
    h(
      "div",
      { class: "cs-panel-header" },
      rule && h("span", { class: "cs-fire-rule", "aria-hidden": "true" }),
      h("h2", { class: "cs-heading", id }, title),
      meta && h("span", { class: "cs-panel-meta" }, meta),
    ),
    h("div", { class: "cs-scroll" }, table),
  );

/** @param {Awaited<ReturnType<typeof loadHub>>["products"][number]} entry */
function productRow({ slug, product }) {
  const hub = `/${encodeURIComponent(product.route ?? slug)}`;
  const inbox = `${hub}/inbox`;
  const signals = product.signals;
  const health = signals?.health;
  const engagement = signals?.engagement;
  const latest = product.latestRelease;
  const change = engagement ? changeText(engagement.change) : "";
  return h(
    "tr",
    { "data-product": slug, "data-colour": product.colour ?? "" },
    productCell(product.name, hub, product.colour),
    h(
      "td",
      { class: "health-cell" },
      health ? statusPill(health) : h("span", { class: "muted" }, BLANK),
      health?.reason &&
        !UNHEALTHY.includes(health.status) &&
        h("div", { class: "cell-note cs-truncate", title: health.reason }, health.reason),
    ),
    h(
      "td",
      { class: "usage-cell" },
      engagement
        ? [
            h("span", { class: "figure" }, engagement.value === null ? "No data yet" : formatCount(engagement.value)),
            change && h("span", { class: "change muted" }, ` ${change}`),
            h("div", { class: "cell-note cs-truncate", title: engagement.label }, engagement.label),
          ]
        : h("span", { class: "muted" }, "No usage figures yet."),
    ),
    h(
      "td",
      { class: "trend" },
      engagement &&
        sparkline(
          engagement.series.map(point => point.value),
          engagement.label,
        ),
    ),
    h(
      "td",
      null,
      signals?.beta
        ? h("span", { class: `beta-badge${signals.beta.amber ? " amber" : ""}` }, betaText(signals.beta))
        : h("span", { class: "muted" }, BLANK),
    ),
    h(
      "td",
      null,
      latest
        ? [
            link(
              `${hub}/releases/${encodeURIComponent(latest.id)}`,
              `${latest.ref ?? latest.sha.slice(0, 7)} to ${latest.environment}`,
            ),
            h("span", { class: "muted" }, `, ${formatDay(latest.at)}`),
          ]
        : h("span", { class: "muted" }, BLANK),
    ),
    h(
      "td",
      { class: "inbox-cell" },
      link(`${inbox}?state=new`, `${product.new} new`),
      h("span", { class: "muted" }, " · "),
      link(`${inbox}?state=open`, `${product.open} open`),
    ),
  );
}

/**
 * @param {import("../api.js").Counts} counts
 * @param {Awaited<ReturnType<typeof loadHub>>["products"]} products
 * @param {import("../api.js").FailingRepository[]} unowned
 * @param {number} total
 */
function statTiles(counts, products, unowned, total) {
  const waiting = products.flatMap(({ needs }) => needs.releases);
  const oldestRelease = waiting.map(release => release.createdAt).sort()[0];
  const released = counts.releasesWaiting ?? 0;
  const owed = counts.replyOwed ?? 0;
  const failing = counts.repositoriesFailing ?? 0;
  const connected = counts.guardianConnected !== false;
  const read = [
    counts.guardianStandard && `Standard ${counts.guardianStandard}`,
    counts.guardianRefreshedAt && `read ${agoText(counts.guardianRefreshedAt)}`,
  ].filter(Boolean);
  const split = splitText([
    ...products.map(({ product, count }) => ({ name: product.name, needs: count })),
    { name: "Repositories", needs: unowned.length },
  ]);
  const guardian = !connected ? "Not connected" : failing > 0 ? `${failing} failing` : "All passing";
  const guardianNote = !connected
    ? "Engage can't read its results yet"
    : read.length
      ? read.join(" · ")
      : "No results read yet";
  return h(
    "div",
    { class: "cs-stats" },
    statTile("Needs you", total, split, total > 0),
    statTile(
      "Releases waiting",
      released,
      released > 0 && oldestRelease ? `Oldest ${waitedFor(oldestRelease)}` : "None waiting",
    ),
    statTile(
      "Replies owed",
      owed,
      owed > 0 && counts.oldestReplyOwedAt ? `Oldest ${waitedFor(counts.oldestReplyOwedAt)}` : "None owed",
    ),
    statTile("Guardian", guardian, guardianNote),
  );
}

/**
 * @param {HTMLElement} container
 * @returns {import("../router.js").Page}
 */
export function homePage(container) {
  document.title = "Home – Engage";
  const root = h("div", { class: "home" }, loading());
  container.append(root);
  let alive = true;

  const header = () =>
    h(
      "div",
      { class: "cs-page-header" },
      h("h1", { class: "cs-title" }, "Home"),
      h("span", { class: "cs-context" }, formatToday(new Date())),
    );

  const draw = () =>
    loadHub()
      .then(({ counts, products }) => {
        if (!alive) return;
        const unowned = counts.noProductRepositoriesFailing ?? [];
        const total = products.reduce((sum, { count }) => sum + count, 0) + unowned.length;
        const needs = needRows(products, unowned);
        replace(
          root,
          header(),
          statTiles(counts, products, unowned, total),
          panel(
            "needs-title",
            "Needs you",
            "Most urgent first",
            true,
            h(
              "table",
              { class: "cs-table" },
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  ["Product", "What", "Detail"].map(name => h("th", { scope: "col" }, name)),
                  h("th", { scope: "col", class: "cs-num" }, "Waiting"),
                  h("th", { scope: "col", class: "cs-actions" }, "Action"),
                ),
              ),
              h(
                "tbody",
                null,
                needs.length
                  ? needs
                  : h(
                      "tr",
                      { "data-kind": "empty" },
                      h(
                        "td",
                        { class: "quiet", colspan: COLUMNS },
                        "Nothing needs you. New feedback lands here and pings Discord.",
                      ),
                    ),
              ),
            ),
          ),
          panel(
            "products-title",
            "Products",
            null,
            false,
            h(
              "table",
              { class: "cs-table" },
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  ["Product", "Health", "Active users, 30 days", "Trend", "Beta", "Latest release", "Inbox"].map(name =>
                    h("th", { scope: "col" }, name),
                  ),
                ),
              ),
              h(
                "tbody",
                null,
                products.length
                  ? products.map(productRow)
                  : h(
                      "tr",
                      null,
                      h(
                        "td",
                        { class: "quiet", colspan: 7 },
                        "No products yet. Add one to the registry and it appears here.",
                      ),
                    ),
              ),
            ),
          ),
        );
      })
      .catch(error => {
        if (alive) replace(root, header(), failure(error.message));
      });
  draw();

  return {
    update() {},
    destroy() {
      alive = false;
    },
  };
}
