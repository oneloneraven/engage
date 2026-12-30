import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminIdentity,
  appIdentity,
  clearAccessKeyCache,
  serviceIdentity,
  verifyAccessJwt,
} from "../../src/lib/access.js";

const TEAM = "example.cloudflareaccess.com";
const AUD = "test-audience";
const NOW = 1_800_000_000;

/** @type {CryptoKeyPair} */
let keys;
/** @type {JsonWebKey} */
let publicJwk;

/** @param {object} value */
const b64url = value =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/**
 * @param {object} [claims]
 * @param {string} [kid]
 * @param {string} [alg]
 */
async function sign(claims = {}, kid = "k1", alg = "RS256") {
  const header = b64url({ alg, kid });
  const payload = b64url({
    aud: [AUD],
    iss: `https://${TEAM}`,
    exp: NOW + 300,
    email: "owner@example.test",
    ...claims,
  });
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, new TextEncoder().encode(`${header}.${payload}`)),
  );
  const sig = btoa(String.fromCharCode(...signature))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${header}.${payload}.${sig}`;
}

const certs = () => vi.fn(async () => Response.json({ keys: [{ ...publicJwk, kid: "k1", alg: "RS256", use: "sig" }] }));

beforeAll(async () => {
  keys = /** @type {CryptoKeyPair} */ (
    await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )
  );
  publicJwk = /** @type {JsonWebKey} */ (await crypto.subtle.exportKey("jwk", keys.publicKey));
});

beforeEach(clearAccessKeyCache);

describe("verifyAccessJwt", () => {
  const verify = async (/** @type {string} */ token, fetchImpl = certs()) =>
    verifyAccessJwt(token, { teamDomain: TEAM, aud: AUD, fetchImpl, nowS: NOW });

  it("returns the email for a valid token", async () => {
    expect(await verify(await sign())).toEqual({ email: "owner@example.test" });
  });

  it("refuses the wrong audience", async () => {
    expect(await verify(await sign({ aud: ["someone-else"] }))).toBeNull();
  });

  it("refuses the wrong issuer", async () => {
    expect(await verify(await sign({ iss: "https://evil.cloudflareaccess.com" }))).toBeNull();
  });

  it("refuses a token expired by 61 seconds", async () => {
    expect(await verify(await sign({ exp: NOW - 61 }))).toBeNull();
  });

  it("refuses a token that isn't valid yet, beyond the clock skew", async () => {
    expect(await verify(await sign({ nbf: NOW + 61 }))).toBeNull();
    expect(await verify(await sign({ nbf: NOW + 59 }))).toEqual({ email: "owner@example.test" });
  });

  it("accepts an audience given as a string and refuses one that doesn't include it", async () => {
    expect(await verify(await sign({ aud: AUD }))).toEqual({ email: "owner@example.test" });
    expect(await verify(await sign({ aud: "someone-else" }))).toBeNull();
  });

  it("refuses an algorithm other than RS256, whatever the signature", async () => {
    expect(await verify(await sign({}, "k1", "HS256"))).toBeNull();
    expect(await verify(await sign({}, "k1", "none"))).toBeNull();
  });

  it("refuses a token with no email", async () => {
    expect(await verify(await sign({ email: undefined }))).toBeNull();
  });

  it("refuses a tampered payload", async () => {
    const [header, , signature] = (await sign()).split(".");
    const forged = b64url({ aud: [AUD], iss: `https://${TEAM}`, exp: NOW + 300, email: "attacker@example.test" });
    expect(await verify(`${header}.${forged}.${signature}`)).toBeNull();
  });

  it("refetches the keys once for an unknown kid, then refuses", async () => {
    const fetchImpl = certs();
    await verify(await sign(), fetchImpl);
    expect(await verify(await sign({}, "k2"), fetchImpl)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("adminIdentity", () => {
  const request = (/** @type {string} */ token) =>
    new Request("https://admin.example.test/", { headers: { "Cf-Access-Jwt-Assertion": token } });

  it("refuses everything when the audience isn't configured, even a valid token", async () => {
    const env = { APP_ENV: "production", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "" };
    expect(await adminIdentity(request(await sign()), env, { fetchImpl: certs(), nowS: NOW })).toBeNull();
  });

  const owned = { APP_ENV: "production", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, OWNER_EMAIL: "Owner@Example.test" };

  it("accepts a valid token for the owner, matching the email case-insensitively", async () => {
    expect(await adminIdentity(request(await sign()), owned, { fetchImpl: certs(), nowS: NOW })).toEqual({
      email: "owner@example.test",
    });
  });

  it("refuses a valid token for anyone other than the owner", async () => {
    const token = await sign({ email: "someone@example.test" });
    expect(await adminIdentity(request(token), owned, { fetchImpl: certs(), nowS: NOW })).toBeNull();
  });

  it("refuses even the owner when the owner email isn't configured", async () => {
    const env = { ...owned, OWNER_EMAIL: "" };
    expect(await adminIdentity(request(await sign()), env, { fetchImpl: certs(), nowS: NOW })).toBeNull();
  });

  it("refuses a request with no token", async () => {
    const env = { APP_ENV: "production", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
    expect(await adminIdentity(new Request("https://admin.example.test/"), env)).toBeNull();
  });

  it("only skips the check in e2e and local development", async () => {
    const off = { ADMIN_ACCESS_CHECK: "off", ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
    const bare = new Request("https://localhost/");
    expect(await adminIdentity(bare, { ...off, APP_ENV: "e2e" })).toEqual({ email: "dev@localhost" });
    expect(await adminIdentity(bare, { ...off, APP_ENV: "development" })).toEqual({ email: "dev@localhost" });
    expect(await adminIdentity(bare, { ...off, APP_ENV: "production" })).toBeNull();
    expect(await adminIdentity(bare, { ...off, APP_ENV: "preview" })).toBeNull();
  });
});

describe("appIdentity", () => {
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_APP_AUD: AUD, OWNER_EMAIL: "owner@example.test" };
  const identity = async (claims = {}, headers = {}, over = {}) =>
    appIdentity(
      new Request("https://app.example.test/", {
        headers: { "Cf-Access-Jwt-Assertion": await sign(claims), ...headers },
      }),
      { ...env, ...over },
      { fetchImpl: certs(), nowS: NOW },
    );

  it("accepts the owner's token for the app", async () => {
    expect(await identity()).toEqual({ email: "owner@example.test" });
    expect(await identity({}, { Cookie: "theme=dark" })).toEqual({ email: "owner@example.test" });
  });

  it("refuses anyone else, and a token for another application", async () => {
    expect(await identity({ email: "someone@example.test" })).toBeNull();
    expect(await identity({ aud: ["admin-audience"] })).toBeNull();
  });

  it.each(["CF_Authorization=x", "theme=dark; CF_Authorization=x", "cf_authorization=x", "CF_Authorization_abc=x"])(
    "refuses a browser's Access session: %s",
    async cookie => {
      expect(await identity({}, { Cookie: cookie })).toBeNull();
    },
  );

  it("refuses everything until its audience is configured, in every environment", async () => {
    expect(await identity({}, {}, { ACCESS_APP_AUD: undefined })).toBeNull();
    const off = { ADMIN_ACCESS_CHECK: "off", APP_ENV: "e2e", ACCESS_APP_AUD: undefined };
    expect(await identity({}, {}, off)).toBeNull();
  });
});

describe("serviceIdentity", () => {
  const CLIENT = "guardian-client.access";
  const target = { aud: AUD, clientId: CLIENT };
  const env = { ACCESS_TEAM_DOMAIN: TEAM };
  const options = () => ({ fetchImpl: certs(), nowS: NOW });
  const request = token =>
    new Request("https://engage.example.test/v1/releases/approved", { headers: { "Cf-Access-Jwt-Assertion": token } });
  const serviceToken = (claims = {}) => sign({ email: undefined, common_name: CLIENT, type: "app", ...claims });

  it("accepts the one client's token for the application", async () => {
    expect(await serviceIdentity(request(await serviceToken()), env, target, options())).toEqual({ clientId: CLIENT });
  });

  it("refuses the owner's JWT, and a token with an email even if it names the client", async () => {
    expect(await serviceIdentity(request(await sign()), env, target, options())).toBeNull();
    expect(
      await serviceIdentity(request(await serviceToken({ email: "owner@example.test" })), env, target, options()),
    ).toBeNull();
  });

  it("refuses another audience, another client, an expired token and a missing token", async () => {
    expect(await serviceIdentity(request(await serviceToken({ aud: ["other"] })), env, target, options())).toBeNull();
    expect(
      await serviceIdentity(request(await serviceToken({ common_name: "other.access" })), env, target, options()),
    ).toBeNull();
    expect(await serviceIdentity(request(await serviceToken({ exp: NOW - 61 })), env, target, options())).toBeNull();
    expect(await serviceIdentity(new Request("https://engage.example.test/"), env, target)).toBeNull();
  });

  it("refuses everything when anything is missing from the configuration, and never skips the check", async () => {
    const token = await serviceToken();
    for (const [environment, wanted] of [
      [env, { aud: "", clientId: CLIENT }],
      [env, { aud: AUD, clientId: "" }],
      [{}, target],
    ]) {
      expect(await serviceIdentity(request(token), environment, wanted, options())).toBeNull();
    }
    const bypass = { ...env, APP_ENV: "e2e", ADMIN_ACCESS_CHECK: "off" };
    expect(await serviceIdentity(new Request("https://localhost/"), bypass, target)).toBeNull();
  });
});
