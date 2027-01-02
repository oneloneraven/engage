import { browser } from "@wdio/globals";

export const BROWSER_NAMES = ["chrome", "firefox"];

export const SHARED_OWED = "e2e-shared-owed";
export const HOSTILE_MESSAGE = "<img src=x onerror=alert(1)>\n```\n@raven `code` <b>bold</b>";
export const CONSENT_MESSAGE = "Love the offline mode. It never loses my logbook.";
export const FORMATTED_HTML =
  '<p id="formatted" style="color: rgb(160, 0, 0)">Formatted hello</p>' +
  "<script>document.body.insertAdjacentHTML('beforeend', '<p id=\"ran\">Script ran</p>')</script>";
export const ISSUE_URL = "https://github.com/oneloneraven/climbing-logbook/issues/7";
export const SHARED_RELEASE = "e2e-shared-release";

// A full URL, not a "**/" glob: Chrome 158 with WebdriverIO 10.2 intercepts a "**/" request but never answers it.
export const api = path => new URL(path, browser.options.baseUrl).href;

/**
 * The shared release as `GET /api/releases/:id` answers for it, with no link to Coraxia.
 * @param {string} state
 * @param {string | null} [approveUrl]
 */
export const releaseDetail = (state, approveUrl = null) => ({
  release: {
    id: SHARED_RELEASE,
    repo: "oneloneraven/climbing-logbook",
    product: "cl",
    productName: "Climbing Logbook",
    environment: "production",
    sha: "e2e0000000000000000000000000000000000000",
    ref: "v1.14.0",
    runId: 4242,
    runAttempt: 1,
    callbackUrl: "https://api.github.com/x",
    installationId: 7,
    state,
    note: null,
    createdAt: "2026-11-28T10:00:00.000Z",
    decidedAt: null,
    decidedBy: null,
    outcome: null,
    endedAt: null,
    dismissedAt: null,
    runUrl: "https://github.com/oneloneraven/climbing-logbook/actions/runs/4242",
  },
  approveUrl,
  pulls: [],
  checks: { conclusion: "success", url: null },
  redeploy: false,
  reason: null,
});

const HOUR_MS = 3_600_000;

/**
 * `GET /api/counts` for a hub: Climbing Logbook, healthy, with 420 active users, a beta nine days ahead, a release
 * waiting and a reply owed, with the items and releases that go with it.
 * @param {Record<string, unknown>} [product] what to change on the product
 */
export function hubMocks(product = {}) {
  const now = Date.now();
  const iso = ago => new Date(now - ago).toISOString();
  const owed = {
    id: "long",
    product: "cl",
    kind: "feedback",
    subject: "A very long subject that keeps going well past the cell width",
    contactName: null,
    replyOwedAt: iso(3 * HOUR_MS),
  };
  const release = {
    id: "r1",
    product: "cl",
    productName: "Climbing Logbook",
    repo: "oneloneraven/climbing-logbook",
    ref: "v2.0.0",
    sha: "abcdef1234567",
    environment: "production",
    state: "pending",
    createdAt: iso(2 * HOUR_MS),
    approveUrl: "https://coraxia.example/approve?release=r1",
  };
  const latestRelease = {
    id: "r0",
    ref: "v1.13.0",
    sha: "0123456789",
    environment: "production",
    at: iso(30 * 24 * HOUR_MS),
  };
  const engagement = [
    {
      metric: "visits",
      label: "Visits in the last 30 days",
      value: 420,
      series: [
        { day: "a", value: 1 },
        { day: "b", value: 3 },
        { day: "c", value: 2 },
      ],
      change: 40,
      link: "https://analytics.example/site",
      breakdown: false,
      today: 7,
      current: true,
    },
    {
      metric: "downloads",
      label: "Downloads in the last 30 days",
      value: 12,
      series: [{ day: "a", value: 12 }],
      change: null,
      link: null,
      breakdown: true,
      today: null,
      current: false,
    },
  ];
  return {
    counts: {
      new: 2,
      open: 3,
      replyOwed: 1,
      releasesWaiting: 1,
      oldestReplyOwedAt: owed.replyOwedAt,
      byProduct: {
        cl: {
          name: "Climbing Logbook",
          route: "climbing-logbook",
          colour: "gold",
          new: 2,
          open: 3,
          replyOwed: 1,
          unread: 2,
          hasInbox: true,
          hasUsage: true,
          releasesWaiting: 1,
          latestRelease,
          signals: {
            health: { status: "healthy", reason: "All monitors up", link: null, checkedAt: iso(HOUR_MS) },
            engagement,
            beta: null,
            parts: [
              {
                id: "web-app",
                name: "Web app",
                repos: ["oneloneraven/climbing-logbook"],
                beta: { version: "v1.15.0", production: "v1.14.0", since: iso(9 * 24 * HOUR_MS), amber: true },
                production: { version: "v1.14.0", since: iso(30 * 24 * HOUR_MS) },
                requests: null,
                internal: false,
                promoteRepo: null,
                alpha: null,
                promotion: null,
                health: { status: "healthy", reason: "All monitors up", link: null, checkedAt: iso(HOUR_MS) },
                engagement,
                latestRelease,
              },
            ],
          },
          ...product,
        },
      },
    },
    items: { items: [owed], next: null },
    releases: { releases: [release] },
  };
}

/** @param {string} browserName */
export function idsFor(browserName) {
  const prefix = `e2e-${browserName.toLowerCase()}`;
  return {
    hostile: `${prefix}-hostile`,
    noEmail: `${prefix}-no-email`,
    consent: `${prefix}-consent`,
    email: `${prefix}-email`,
    unread: `${prefix}-unread`,
    star: `${prefix}-star`,
    archive: `${prefix}-archive`,
    remove: `${prefix}-remove`,
    junk: `${prefix}-junk`,
    junkRemove: `${prefix}-junk-remove`,
    linked: `${prefix}-linked`,
    reply: `${prefix}-reply`,
  };
}

/** @param {string | number | null} value */
const sql = value =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;

/**
 * @param {Record<string, string | number | null>} columns
 * @param {string} table
 */
const insert = (table, columns) =>
  `INSERT INTO ${table} (${Object.keys(columns).join(", ")}) VALUES (${Object.values(columns).map(sql).join(", ")});`;

/**
 * @param {{ id: string, product: string, kind: string, source: string, subject?: string | null, email?: string | null, name?: string | null, consent?: boolean, minutesAgo: number, read?: boolean, junk?: boolean, owed?: boolean, body: string, html?: string, issueNumber?: number, authResult?: string | null }} item
 * @param {Date} now
 */
function itemSql(item, now) {
  const at = new Date(now.getTime() - item.minutesAgo * 60_000).toISOString();
  return [
    insert("items", {
      id: item.id,
      product: item.product,
      kind: item.kind,
      source: item.source,
      subject: item.subject ?? null,
      contact_email: item.email ?? null,
      contact_name: item.name ?? null,
      quote_consent: item.consent ? 1 : 0,
      credit: item.consent ? "name" : null,
      app_version: item.source === "app" ? "2.4.1" : null,
      source_page: item.source === "web" ? "/help" : null,
      auth_result: item.authResult ?? null,
      context: item.context ? JSON.stringify(item.context) : null,
      junk: item.junk ? 1 : 0,
      read_at: item.read ? at : null,
      reply_owed_at: item.owed ? at : null,
      issue_number: item.issueNumber ?? null,
      issue_url: item.issueNumber ? ISSUE_URL.replace(/\d+$/, String(item.issueNumber)) : null,
      created_at: at,
      last_activity_at: at,
    }),
    insert("messages", {
      id: `${item.id}-m1`,
      item_id: item.id,
      direction: "in",
      from_addr: item.email ?? null,
      body_text: item.body,
      body_html: item.html ?? null,
      created_at: at,
    }),
  ].join("\n");
}

const DAY_MS = 86_400_000;

/**
 * Home's signals: Climbing Logbook healthy with one monitor up, with 60 days of visits and beta nine days ahead; Deaftly
 * not monitored, with no engagement source.
 * @param {Date} now
 */
function signalsSql(now) {
  const yesterday = Date.parse(now.toISOString().slice(0, 10)) - DAY_MS;
  const engagement = JSON.stringify([
    {
      source: "web-visits",
      metric: "visits",
      label: "Website visits in the last 30 days, a rough estimate",
      primary: true,
    },
  ]);
  const monitor = { id: "101", name: "Climbing Logbook app", url: "https://uptime.example/monitors/101" };
  return [
    `UPDATE products SET engagement = ${sql(engagement)} WHERE slug = 'cl';`,
    "UPDATE products SET engagement = '[]' WHERE slug = 'deaftly';",
    `UPDATE products SET health_sources = ${sql(JSON.stringify({ betterStack: { monitors: [monitor] } }))} WHERE slug = 'cl';`,
    "UPDATE products SET health_sources = '{}' WHERE slug = 'deaftly';",
    insert("health_state", {
      product: "cl",
      status: "healthy",
      reason: null,
      link: null,
      monitors: JSON.stringify([{ name: monitor.name, url: monitor.url, status: "up" }]),
      checked_at: now.toISOString(),
    }),
    insert("health_state", {
      product: "deaftly",
      status: "unmonitored",
      reason: null,
      link: null,
      checked_at: now.toISOString(),
    }),
    insert("deployed_versions", {
      product: "cl",
      environment: "production",
      version: "v1.14.0",
      first_seen: new Date(now.getTime() - 20 * DAY_MS).toISOString(),
      last_seen: now.toISOString(),
    }),
    insert("deployed_versions", {
      product: "cl",
      environment: "beta",
      version: "v1.15.0",
      first_seen: new Date(now.getTime() - 9 * DAY_MS).toISOString(),
      last_seen: now.toISOString(),
    }),
    insert("play_versions", {
      product: "deaftly",
      part: "app",
      alpha_published: "v1.17.0",
      checked_at: now.toISOString(),
    }),
    insert("deployed_versions", {
      product: "deaftly",
      part: "app",
      environment: "production",
      version: "v1.16.4",
      first_seen: new Date(now.getTime() - 20 * DAY_MS).toISOString(),
      last_seen: now.toISOString(),
    }),
    insert("deployed_versions", {
      product: "deaftly",
      part: "app",
      environment: "beta",
      version: "v1.17.0",
      first_seen: new Date(now.getTime() - DAY_MS / 24).toISOString(),
      last_seen: now.toISOString(),
      ahead_since: new Date(now.getTime() - 3 * DAY_MS).toISOString(),
      releases_ahead: 7,
    }),
    ...[
      ["cl", "web-app", "production", "v1.14.0", 12],
      ["cl", "web-app", "beta", "v1.15.0", 9],
      ["core", "engage", "production", "v0.53.1", 1],
      ["deaftly", "website", "production", "v2.4.1", 21],
    ].map(([product, part, environment, version, days]) =>
      insert("deployed_versions", {
        product,
        part,
        environment,
        version,
        first_seen: new Date(now.getTime() - days * DAY_MS).toISOString(),
        last_seen: now.toISOString(),
      }),
    ),
    insert("request_snapshots", {
      product: "core",
      dataset: "engage_requests",
      day: new Date(yesterday).toISOString().slice(0, 10),
      requests: 2000,
      server_errors: 2,
      p95_ms: 180,
    }),
    ...Array.from({ length: 60 }, (_, n) =>
      insert("metric_snapshots", {
        product: "cl",
        metric: "visits",
        day: new Date(yesterday - n * DAY_MS).toISOString().slice(0, 10),
        value: n < 30 ? 12 + (n % 5) : 10,
      }),
    ),
    insert("metric_today", {
      product: "cl",
      metric: "visits",
      day: now.toISOString().slice(0, 10),
      value: 7,
      read_at: now.toISOString(),
    }),
  ];
}

/**
 * Guardian's last results: two checks, every repository passing, so the real counts aren't changed. Failures are mocked per test.
 * @param {Date} now
 */
function guardianSql(now) {
  const at = now.toISOString();
  return [
    "DELETE FROM guardian_results;",
    "DELETE FROM guardian_snapshot;",
    insert("guardian_snapshot", {
      id: 1,
      standard_version: "v1.18.0",
      refreshed_at: at,
      attempted_at: at,
      error: null,
    }),
    ...["climbing-logbook", "engage"].flatMap(target =>
      [
        ["ruleset", "Default branch ruleset"],
        ["labels", "Labels"],
      ].map(([check_id, title]) =>
        insert("guardian_results", { target, check_id, title, status: "pass", reason: "", link: null, checked_at: at }),
      ),
    ),
  ];
}

/** The fixture rows every e2e run starts from. Each browser gets its own items, so parallel browsers never meet. */
export function seedSql(now = new Date()) {
  const statements = [
    "DELETE FROM testimonials WHERE item_id LIKE 'e2e-%';",
    "DELETE FROM attachments WHERE item_id LIKE 'e2e-%';",
    "DELETE FROM messages WHERE item_id LIKE 'e2e-%';",
    "DELETE FROM items WHERE id LIKE 'e2e-%';",
    "DELETE FROM releases WHERE id LIKE 'e2e-%';",
    "DELETE FROM health_state;",
    "DELETE FROM deployed_versions;",
    "DELETE FROM play_versions;",
    "DELETE FROM metric_snapshots;",
    "DELETE FROM metric_today;",
    "DELETE FROM request_snapshots;",
    "DELETE FROM testers;",
    ...guardianSql(now),
    ...signalsSql(now),
    ...[
      {
        google_email: "tester.one@example.com",
        confirmed_at: "2026-12-20T10:00:00.000Z",
        added_at: "2026-12-20T12:00:00.000Z",
        invited_at: "2026-12-20T12:00:00.000Z",
      },
      {
        google_email: "tester.two@example.com",
        contact_email: "two@example.org",
        confirmed_at: "2026-12-21T10:00:00.000Z",
        added_at: "2026-12-21T12:00:00.000Z",
        invited_at: "2026-12-21T12:00:00.000Z",
      },
      { google_email: "tester.three@example.com" },
      { google_email: "tester.four@example.com", confirmed_at: "2026-12-22T10:00:00.000Z" },
      { google_email: "tester.five@example.com", confirmed_at: "2026-12-23T10:00:00.000Z" },
      {
        google_email: "tester.six@example.com",
        confirmed_at: "2026-12-20T10:00:00.000Z",
        added_at: "2026-12-20T12:00:00.000Z",
        invited_at: "2026-12-20T12:00:00.000Z",
        left_at: "2026-12-23T10:00:00.000Z",
      },
    ].map((tester, n) =>
      insert("testers", {
        id: `e2e-tester-${n}`,
        inbox: tester.contact_email ?? tester.google_email,
        product: "deaftly",
        created_at: "2026-12-20T09:00:00.000Z",
        ...tester,
      }),
    ),
    insert("releases", {
      id: SHARED_RELEASE,
      repo: "oneloneraven/climbing-logbook",
      product: "cl",
      environment: "production",
      sha: "e2e0000000000000000000000000000000000000",
      ref: "v1.14.0",
      run_id: 4242,
      run_attempt: 1,
      callback_url:
        "https://api.github.com/repos/oneloneraven/climbing-logbook/actions/runs/4242/deployment_protection_rule",
      installation_id: 7,
      created_at: new Date(now.getTime() - 20 * 60_000).toISOString(),
    }),
    itemSql(
      {
        id: SHARED_OWED,
        product: "cl",
        kind: "issue",
        source: "app",
        subject: "The map is blank",
        email: "owed@example.test",
        name: "Alex",
        minutesAgo: 30,
        read: true,
        owed: true,
        body: "The map stays blank on my phone.",
      },
      now,
    ),
  ];
  for (const browserName of BROWSER_NAMES) {
    const ids = idsFor(browserName);
    statements.push(
      itemSql(
        {
          id: ids.hostile,
          product: "cl",
          kind: "feedback",
          source: "web",
          email: "hostile@example.test",
          minutesAgo: 1,
          body: HOSTILE_MESSAGE,
        },
        now,
      ),
      itemSql(
        {
          id: ids.noEmail,
          product: "cl",
          kind: "issue",
          source: "app",
          subject: `No email ${browserName}`,
          context: { reportedUsername: "alex_c", reportedEntryId: "e-42" },
          minutesAgo: 2,
          body: "I could not find the export button.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.consent,
          product: "deaftly",
          kind: "feedback",
          source: "web",
          email: "sam@example.test",
          name: "Sam",
          consent: true,
          minutesAgo: 3,
          body: CONSENT_MESSAGE,
        },
        now,
      ),
      itemSql(
        {
          id: ids.email,
          product: "deaftly",
          kind: "email",
          source: "email",
          subject: `Question from ${browserName}`,
          email: "asker@example.test",
          minutesAgo: 4,
          read: true,
          authResult: '{"spf":"pass","dkim":"pass","dmarc":"pass"}',
          body: "Does it work with captions turned off?",
          html: FORMATTED_HTML,
        },
        now,
      ),
      itemSql(
        {
          id: ids.unread,
          product: "cl",
          kind: "email",
          source: "email",
          subject: `Unread subject ${browserName}`,
          email: "reader@example.test",
          minutesAgo: 5,
          body: "Is this read yet?",
        },
        now,
      ),
      itemSql(
        {
          id: ids.star,
          product: "cl",
          kind: "feedback",
          source: "web",
          subject: `Star me ${browserName}`,
          minutesAgo: 6,
          read: true,
          body: "Worth keeping.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.archive,
          product: "cl",
          kind: "feedback",
          source: "web",
          subject: `Archive me ${browserName}`,
          minutesAgo: 7,
          read: true,
          body: "Dealt with.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.remove,
          product: "cl",
          kind: "feedback",
          source: "web",
          subject: `Delete me ${browserName}`,
          minutesAgo: 8,
          read: true,
          body: "Please erase this.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.junk,
          product: "cl",
          kind: "email",
          source: "email",
          subject: `Cheap pills ${browserName}`,
          email: "spam@example.test",
          minutesAgo: 9,
          read: true,
          junk: true,
          body: "Buy now.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.junkRemove,
          product: "cl",
          kind: "email",
          source: "email",
          subject: `Erase this spam ${browserName}`,
          email: "bot@example.test",
          minutesAgo: 9,
          read: true,
          junk: true,
          body: "Buy more.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.linked,
          product: "cl",
          kind: "issue",
          source: "app",
          subject: `Already filed ${browserName}`,
          minutesAgo: 10,
          read: true,
          issueNumber: 7,
          body: "The export is empty.",
        },
        now,
      ),
      itemSql(
        {
          id: ids.reply,
          product: "cl",
          kind: "feedback",
          source: "web",
          subject: `Reply to me ${browserName}`,
          email: "replyee@example.test",
          minutesAgo: 11,
          read: true,
          body: "Can I export to CSV?",
        },
        now,
      ),
    );
  }
  return `${statements.join("\n")}\n`;
}

/**
 * `GET /api/counts` for Home: every shape of part, without depending on what's seeded.
 * @param {Record<string, unknown>} [change] what to change on the counts
 */
export function homeCounts(change = {}) {
  const now = Date.now();
  const ago = hours => new Date(now - hours * HOUR_MS).toISOString();
  const healthy = { status: "healthy", reason: null, link: null, checkedAt: ago(1 / 30) };
  const part = (id, name, rest = {}) => ({
    id,
    name,
    repos: [],
    beta: null,
    production: null,
    requests: null,
    internal: false,
    promoteRepo: null,
    promotion: null,
    health: healthy,
    engagement: [],
    ...rest,
  });
  const product = (name, route, parts, rest = {}) => ({
    name,
    route,
    colour: "gold",
    icon: null,
    hasInbox: false,
    new: 0,
    open: 0,
    replyOwed: 0,
    oldestReplyOwedAt: null,
    latestMessageAt: null,
    signals: { health: healthy, engagement: [], beta: null, parts },
    ...rest,
  });
  return {
    new: 6,
    open: 12,
    replyOwed: 1,
    releasesWaiting: 0,
    byProduct: {
      cl: product("Climbing Logbook", "climbing-logbook", [part("web-app", "Web app")], {
        icon: "/products/cl.svg",
        hasInbox: true,
        new: 6,
        open: 12,
        replyOwed: 1,
        oldestReplyOwedAt: ago(0.5),
        latestMessageAt: ago(2),
      }),
      deaftly: product(
        "Deaftly",
        "deaftly",
        [
          part("app", "Android app", { repos: ["oneloneraven/deaftly"] }),
          part("website", "Website", {
            repos: ["oneloneraven/deaftly-website"],
            health: {
              ...healthy,
              status: "degraded",
              reason: "2 of 5 regions failing",
              link: "https://uptime.example/1",
            },
          }),
        ],
        { hasInbox: true },
      ),
    },
    ...change,
  };
}

/** Waits out the requests a page's load makes, so that none of them answers after a mock that follows. */
export async function quiet() {
  await browser.execute(
    () =>
      new Promise(done => {
        let seen = -1;
        const look = () => {
          const now = performance.getEntriesByType("resource").filter(entry => entry.name.includes("/api/")).length;
          if (now > 0 && now === seen) done(null);
          else {
            seen = now;
            setTimeout(look, 500);
          }
        };
        look();
      }),
  );
}
