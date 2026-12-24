import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import { getProduct, productForEmailDomain, productForOrigin } from "../src/registry.js";
import { partsOf } from "../src/signals/parts.js";

test("getProduct returns the seeded product with decoded columns", async () => {
  const product = await getProduct(env, "cl");
  expect(product?.name).toBe("Climbing Logbook");
  expect(product?.domains).toEqual(["climbinglogbook.com", "beta.climbinglogbook.com", "my.climbinglogbook.com"]);
  expect(product?.emailAliases).toEqual(["hello", "support"]);
  expect(product?.contextSchema.errorRef.maxLength).toBe(64);
  expect(product?.testimonialsEnabled).toBe(true);
  expect(product?.backupForwardTo).toBeNull();
  expect(product?.discordSecret).toBe("DISCORD_WEBHOOK_CL");
  expect(product?.accountSecret).toBe("ACCOUNT_SECRET_CL");
  expect(product?.thanksUrl).toBe("https://climbinglogbook.com/feedback/thanks");
});

test("getProduct carries the site repository settings", async () => {
  const product = await getProduct(env, "deaftly");
  expect(product?.siteRepo).toBe("oneloneraven/deaftly-website");
  expect(product?.siteDispatchEvent).toBe("testimonials-changed");
  expect(product?.thanksUrl).toBe("https://deaftly.com/feedback/thanks/");
});

test("getProduct returns null for an unknown slug", async () => {
  expect(await getProduct(env, "nope")).toBeNull();
});

test("productForOrigin matches a registered origin", async () => {
  expect((await productForOrigin(env, "https://beta.climbinglogbook.com"))?.slug).toBe("cl");
  expect((await productForOrigin(env, "https://deaftly.com"))?.slug).toBe("deaftly");
});

test("productForOrigin returns null for an unregistered origin", async () => {
  expect(await productForOrigin(env, "https://evil.example")).toBeNull();
  expect(await productForOrigin(env, "https://climbinglogbook.com.evil.example")).toBeNull();
});

test("productForOrigin returns null for a malformed origin", async () => {
  expect(await productForOrigin(env, "not a url")).toBeNull();
  expect(await productForOrigin(env, "")).toBeNull();
});

test("productForEmailDomain matches the email domain exactly, ignoring case", async () => {
  expect((await productForEmailDomain(env, "climbinglogbook.com"))?.slug).toBe("cl");
  expect((await productForEmailDomain(env, "DEAFTLY.com"))?.slug).toBe("deaftly");
  expect(await productForEmailDomain(env, "beta.climbinglogbook.com")).toBeNull();
  expect(await productForEmailDomain(env, "")).toBeNull();
});

test("every product has a route that's a safe, unreserved path segment", async () => {
  const { results } = await env.DB.prepare("SELECT slug, route FROM products").all();
  expect(results.length).toBeGreaterThan(0);
  for (const { route } of results) {
    expect(String(route)).toMatch(/^[a-z0-9-]+$/);
    expect(["search", "items", "api", "assets", "inbox", "releases", "junk"]).not.toContain(route);
  }
  expect(Object.fromEntries(results.map(row => [row.slug, row.route]))).toMatchObject({
    cl: "climbing-logbook",
    deaftly: "deaftly",
  });
});

test("every product with a Worker lists its production one for usage", async () => {
  const { results } = await env.DB.prepare("SELECT slug, health_sources FROM products").all();
  const workers = Object.fromEntries(
    results.map(row => [row.slug, JSON.parse(String(row.health_sources)).cloudflare?.workers]),
  );
  for (const [slug, names] of Object.entries(workers))
    expect(names, slug).toContainEqual(expect.stringMatching(/-production$/));
  expect(workers.cl).toEqual(["climbing-logbook-production", "climbing-logbook-beta"]);
});

test("website visits are labelled as an estimate, and nothing says EU visitors are left out", async () => {
  const { results } = await env.DB.prepare("SELECT engagement FROM products").all();
  const visits = results
    .flatMap(row => JSON.parse(String(row.engagement)))
    .filter(figure => figure.metric === "visits")
    .map(figure => figure.label);
  expect(visits).toHaveLength(4);
  expect(new Set(visits)).toEqual(new Set(["Website visits in the last 30 days, a rough estimate"]));
});

const part = (
  id,
  name,
  monitors,
  metrics,
  repos,
  requests,
  internal = false,
  betaAsset = null,
  promote = false,
  alpha = false,
  play = null,
) => ({
  id,
  name,
  monitors,
  metrics,
  repos,
  versions: { source: "github-releases", repo: repos[0], betaAsset, promote, alpha, play },
  requests,
  internal,
});

test("every product has explicit parts and an icon", async () => {
  const { results } = await env.DB.prepare("SELECT slug, parts, icon FROM products").all();
  const registry = Object.fromEntries(results.map(row => [row.slug, { icon: row.icon, parts: partsOf(row.parts) }]));
  expect(registry).toEqual({
    cl: {
      icon: "/products/cl.svg",
      parts: [
        part(
          "web-app",
          "Web app",
          ["Climbing Logbook home page", "Climbing Logbook app", "Climbing Logbook beta"],
          ["active-users", "visits"],
          ["oneloneraven/climbing-logbook"],
          "climbing_logbook_requests",
          false,
          null,
          true,
        ),
      ],
    },
    deaftly: {
      icon: "/products/deaftly.svg",
      parts: [
        part(
          "app",
          "Android app",
          [],
          ["site-downloads", "downloads"],
          ["oneloneraven/deaftly"],
          null,
          false,
          ".apk",
          true,
          true,
          "com.oneloneraven.deaftly",
        ),
        part(
          "website",
          "Website",
          ["Deaftly website"],
          ["visits"],
          ["oneloneraven/deaftly-website"],
          "deaftly_requests",
        ),
      ],
    },
    core: {
      icon: "/products/core.svg",
      parts: ["Engage", "Guardian", "Coraxia"].map(name => {
        const id = name.toLowerCase();
        return part(id, name, [name], [], [`oneloneraven/${id}`], `${id}_requests`, true);
      }),
    },
    "beyond-borders": {
      icon: "/products/beyond-borders.png",
      parts: [
        part(
          "website",
          "Website",
          ["Beyond Borders"],
          ["visits"],
          ["oneloneraven/beyond-borders"],
          "beyond_borders_requests",
        ),
      ],
    },
    brand: {
      icon: "/products/brand.svg",
      parts: [
        part(
          "website",
          "Website",
          ["One Lone Raven website"],
          ["visits"],
          ["oneloneraven/oneloneraven-website"],
          "oneloneraven_website_requests",
          false,
          null,
          true,
        ),
      ],
    },
  });
});

test("every part's monitors, figures and request dataset are ones its product has", async () => {
  const { results } = await env.DB.prepare("SELECT parts, health_sources, engagement FROM products").all();
  for (const row of results) {
    const sources = JSON.parse(String(row.health_sources));
    const names = (sources.betterStack?.monitors ?? []).map(monitor => monitor.name);
    const datasets = (sources.requests ?? []).map(source => source.dataset);
    const metrics = JSON.parse(String(row.engagement)).map(entry => entry.metric);
    const parts = partsOf(row.parts);
    expect(new Set(parts.flatMap(p => p.monitors))).toEqual(new Set(names));
    expect(new Set(parts.flatMap(p => p.metrics))).toEqual(new Set(metrics));
    expect(new Set(parts.flatMap(p => p.requests ?? []))).toEqual(new Set(datasets));
  }
});

test("a part keeps its request dataset, internal flag and beta asset only when they are well formed", () => {
  const source = betaAsset => ({ source: "github-releases", repo: "a/b", betaAsset });
  const parts = partsOf(
    JSON.stringify([
      { id: "a", name: "A", repos: ["a/b"], requests: "a_requests", internal: true, versions: source(".apk") },
      { id: "b", name: "B", repos: ["a/b"], requests: "Not A Dataset", internal: "yes", versions: source("apk") },
      { id: "c", name: "C", repos: ["a/b"], requests: "x".repeat(65), versions: source(7) },
      { id: "d", name: "D", repos: ["a/b"], versions: source(undefined) },
      { id: "e", name: "E", repos: ["a/b"], versions: { ...source(undefined), promote: true } },
      { id: "f", name: "F", repos: ["a/b"], versions: { ...source(undefined), promote: "yes" } },
    ]),
  );
  expect(parts.map(p => [p.requests, p.internal, p.versions?.betaAsset])).toEqual([
    ["a_requests", true, ".apk"],
    [null, false, null],
    [null, false, null],
    [null, false, null],
    [null, false, null],
    [null, false, null],
  ]);
  expect(parts.map(p => p.versions?.promote)).toEqual([false, false, false, false, true, false]);
});
