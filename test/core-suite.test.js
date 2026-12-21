import { env } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { clearInstallationTokens } from "../src/github/app.js";
import { handleAccountDelete } from "../src/intake/accounts.js";
import { handleSubmission } from "../src/intake/submissions.js";
import { handleGithubWebhook } from "../src/github/webhook.js";
import { hmacHex } from "../src/lib/hmac.js";
import { gatedRepo } from "../src/releases/registry.js";
import { productForEmailDomain } from "../src/registry.js";
import { makeCtx, makeEnv, resetItems, stubFetch } from "./helpers.js";

const MOVING = {
  "oneloneraven/climbing-logbook": "cl",
  "oneloneraven/deaftly-website": "deaftly",
  "oneloneraven/guardian": "core",
  "oneloneraven/engage": "core",
  "oneloneraven/coraxia": "core",
  "oneloneraven/beyond-borders": "beyond-borders",
};

test("every moving repository is gated on production and infra", async () => {
  for (const [repo, product] of Object.entries(MOVING)) {
    expect(await gatedRepo(env, repo), repo).toEqual({ repo, product, environments: ["production", "infra"] });
  }
  expect((await gatedRepo(env, "oneloneraven/deaftly"))?.environments).toEqual(["release"]);
});

test("the brand website is gated on production and infra under its own product, without feedback or testimonials", async () => {
  expect(await gatedRepo(env, "oneloneraven/oneloneraven-website")).toEqual({
    repo: "oneloneraven/oneloneraven-website",
    product: "brand",
    environments: ["production", "infra"],
  });
  const brand = await env.DB.prepare(
    "SELECT name, route, colour, domains, issue_repo, discord_secret, testimonials_enabled FROM products WHERE slug = 'brand'",
  ).first();
  expect(brand).toEqual({
    name: "One Lone Raven",
    route: "brand",
    colour: null,
    domains: "[]",
    issue_repo: "oneloneraven/oneloneraven-website",
    discord_secret: "DISCORD_WEBHOOK_BRAND",
    testimonials_enabled: 0,
  });
});

test("the zone stack is gated on infra only, as part of the Core Suite", async () => {
  expect(await gatedRepo(env, "oneloneraven/oneloneraven-zone")).toEqual({
    repo: "oneloneraven/oneloneraven-zone",
    product: "core",
    environments: ["infra"],
  });
});

test("the two new products are named, routed and coloured without feedback or testimonials", async () => {
  const { results } = await env.DB.prepare(
    "SELECT slug, name, route, colour, domains, issue_repo, discord_secret, testimonials_enabled FROM products WHERE slug IN ('core', 'beyond-borders') ORDER BY slug",
  ).all();
  expect(results).toEqual([
    {
      slug: "beyond-borders",
      name: "Beyond Borders",
      route: "beyond-borders",
      colour: "amber",
      domains: "[]",
      issue_repo: "oneloneraven/beyond-borders",
      discord_secret: "DISCORD_WEBHOOK_BEYOND_BORDERS",
      testimonials_enabled: 0,
    },
    {
      slug: "core",
      name: "Core Suite",
      route: "core",
      colour: "ember",
      domains: "[]",
      issue_repo: "oneloneraven/engage",
      discord_secret: "DISCORD_WEBHOOK_CORE",
      testimonials_enabled: 0,
    },
  ]);
});

test("Climbing Logbook's and Deaftly's products and gating are unchanged", async () => {
  const { results } = await env.DB.prepare(
    "SELECT slug, colour, route FROM products WHERE slug IN ('cl', 'deaftly') ORDER BY slug",
  ).all();
  expect(results).toEqual([
    { slug: "cl", colour: "gold", route: "climbing-logbook" },
    { slug: "deaftly", colour: "flame", route: "deaftly" },
  ]);
});

const submit = (body, headers = {}) => {
  const ctx = makeCtx();
  const request = new Request("https://engage-api.oneloneraven.com/v1/submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", ...headers },
    body: JSON.stringify(body),
  });
  return handleSubmission(request, makeEnv(), ctx).then(async response => {
    await ctx.settled();
    return response;
  });
};

afterEach(() => vi.restoreAllMocks());

test("a product with no domains accepts no web feedback", async () => {
  await resetItems();
  const fetches = stubFetch();
  for (const slug of ["core", "beyond-borders"]) {
    for (const origin of [undefined, "https://core.invalid", "https://oneloneraven.com", "https://evil.example"]) {
      const response = await submit(
        { product: slug, kind: "feedback", source: "web", message: "hello", turnstileToken: "good" },
        origin ? { Origin: origin } : {},
      );
      expect(response.status, `${slug} ${origin}`).toBe(400);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  }
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM items").first()).n).toBe(0);
  expect(fetches.turnstile()).toEqual([]);
});

test("a product with no domains accepts no app reports either", async () => {
  await resetItems();
  for (const slug of ["core", "beyond-borders"]) {
    const response = await submit({ product: slug, kind: "issue", source: "app", message: "hello" });
    expect(response.status).toBe(400);
  }
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM items").first()).n).toBe(0);
});

test("no real mail domain routes to a new product", async () => {
  for (const domain of [
    "oneloneraven.com",
    "engage.oneloneraven.com",
    "coraxia.oneloneraven.com",
    "core",
    "core.invalid",
  ]) {
    const product = await productForEmailDomain(env, domain);
    expect(product?.slug ?? null, domain).toBe(domain === "core.invalid" ? "core" : null);
  }
});

test("an account deletion for a new product is refused while its secret isn't set", async () => {
  for (const slug of ["core", "beyond-borders"]) {
    const request = new Request(`https://engage-api.oneloneraven.com/v1/accounts/${slug}/x`, {
      method: "DELETE",
      headers: { Authorization: "Bearer anything", "CF-Connecting-IP": "203.0.113.9" },
    });
    expect((await handleAccountDelete(request, makeEnv(), slug, "x")).status).toBe(403);
  }
});

const SECRET = "webhook-secret";
let pem;

beforeAll(async () => {
  const keys = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keys.privateKey));
  pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
});

beforeEach(async () => {
  await env.DB.exec("DELETE FROM releases");
  clearInstallationTokens();
});

async function deliver(repo, environment, overrides = {}) {
  const body = JSON.stringify({
    action: "requested",
    environment,
    deployment_callback_url: `https://api.github.com/repos/${repo}/actions/runs/4242/deployment_protection_rule`,
    deployment: { sha: "abc123", ref: "v1.0.0" },
    repository: { full_name: repo },
    installation: { id: 7 },
  });
  return handleGithubWebhook(
    new Request("https://engage-api.oneloneraven.com/v1/github/webhook", {
      method: "POST",
      body,
      headers: {
        "X-GitHub-Event": "deployment_protection_rule",
        "X-Hub-Signature-256": `sha256=${await hmacHex(SECRET, body)}`,
      },
    }),
    makeEnv({ GITHUB_WEBHOOK_SECRET: SECRET, GITHUB_APP_CLIENT_ID: "123", GITHUB_APP_PRIVATE_KEY: pem, ...overrides }),
  );
}

test("a release for a Core Suite repository pings without failing when its webhook isn't set", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const discord = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.includes("/actions/runs/4242")) return Response.json({ run_attempt: 1 });
    discord.push(url);
    return new Response(null, { status: 204 });
  });
  for (const [repo, environment] of [
    ["oneloneraven/coraxia", "production"],
    ["oneloneraven/guardian", "infra"],
    ["oneloneraven/beyond-borders", "production"],
  ]) {
    await env.DB.exec("DELETE FROM releases");
    clearInstallationTokens();
    const response = await deliver(repo, environment);
    expect(response.status, repo).toBe(204);
    const [release] = (
      await env.DB.prepare("SELECT repo, product, environment, state, run_attempt FROM releases").all()
    ).results;
    expect(release).toMatchObject({ repo, environment, state: "pending", run_attempt: 1 });
    expect(release.product).toBe(MOVING[repo]);
  }
  expect(discord).toEqual([]);
  expect(warn.mock.calls.map(call => String(call[0])).join("\n")).toContain("discord.skipped");
});

test("a release for a Core Suite repository pings the product's webhook when it is set", async () => {
  const posts = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/orgs/oneloneraven/installation")) return Response.json({ id: 42 });
    if (url.endsWith("/app/installations/42/access_tokens"))
      return Response.json({ token: "ghs_test", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    if (url.includes("/actions/runs/4242")) return Response.json({ run_attempt: 1 });
    posts.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(null, { status: 204 });
  });
  expect(
    (await deliver("oneloneraven/coraxia", "production", { DISCORD_WEBHOOK_CORE: "https://discord.example/core" }))
      .status,
  ).toBe(204);
  expect(posts).toHaveLength(1);
  expect(posts[0].url).toBe("https://discord.example/core");
  expect(posts[0].body.content).toContain("**Release waiting** · Core Suite");
});
