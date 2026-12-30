import { afterEach, describe, expect, test, vi } from "vitest";
import { areBrowserKeys, encrypt, isPushAddress, publicKeyOf, sendPush } from "../src/notifications/web-push.js";

afterEach(() => vi.restoreAllMocks());

const decode = text => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const encode = bytes =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

// The worked example in RFC 8291, section 5.
const EXAMPLE = {
  message: "When I grow up, I want to be a watermelon",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  senderPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const ENDPOINT = "https://updates.push.services.mozilla.com/wpush/v2/example";
const SUBJECT = "https://engage.oneloneraven.com";

async function examplePair() {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const point = decode(EXAMPLE.senderPublic);
  const jwk = { kty: "EC", crv: "P-256", x: encode(point.slice(1, 33)), y: encode(point.slice(33)) };
  return {
    publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: EXAMPLE.senderPrivate }, curve, true, ["deriveBits"]),
  };
}

async function pushKey() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { key: JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey)), publicKey: pair.publicKey };
}

describe("encrypting", () => {
  test("matches the standard's worked example", async () => {
    const body = await encrypt(EXAMPLE.message, EXAMPLE, { salt: decode(EXAMPLE.salt), sender: await examplePair() });
    expect(encode(body)).toBe(EXAMPLE.body);
  });

  test("never encrypts the same message the same way twice", async () => {
    const [first, second] = await Promise.all([encrypt("x", EXAMPLE), encrypt("x", EXAMPLE)]);
    expect(encode(first)).not.toBe(encode(second));
  });
});

describe("a browser's registration", () => {
  test.each([
    [ENDPOINT, true],
    ["http://updates.push.services.mozilla.com/wpush/v2/x", false],
    ["https://updates.push.services.mozilla.com.example.com/x", false],
    ["https://updates.push.services.mozilla.com@example.com/x", false],
    ["https://someone@updates.push.services.mozilla.com/x", false],
    ["https://updates.push.services.mozilla.com:8443/x", false],
    ["https://fcm.googleapis.com/fcm/send/x", false],
    ["not an address", false],
  ])("%s is accepted: %s", (endpoint, accepted) => {
    expect(isPushAddress(endpoint)).toBe(accepted);
  });

  test("needs a real key and a 16-byte secret", async () => {
    expect(await areBrowserKeys(EXAMPLE)).toBe(true);
    expect(await areBrowserKeys({ ...EXAMPLE, p256dh: "AAAA" })).toBe(false);
    expect(await areBrowserKeys({ ...EXAMPLE, auth: "AAAA" })).toBe(false);
    expect(await areBrowserKeys({ ...EXAMPLE, auth: "%%%" })).toBe(false);
  });
});

describe("sending", () => {
  const subscription = { endpoint: ENDPOINT, p256dh: EXAMPLE.p256dh, auth: EXAMPLE.auth };

  test("signs as Engage, keeps it for a day and refuses redirects", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 201 }));
    const { key, publicKey } = await pushKey();
    const now = new Date("2026-12-30T12:00:00Z");
    expect(await sendPush(subscription, "{}", { key, subject: SUBJECT, now })).toEqual({ outcome: "sent" });

    const [address, options] = fetched.mock.calls[0];
    expect(address).toBe(ENDPOINT);
    expect(options).toMatchObject({ method: "POST", redirect: "manual" });
    expect(options.headers).toMatchObject({ TTL: "86400", "Content-Encoding": "aes128gcm" });
    const [, token, sent] = /^vapid t=(\S+), k=(\S+)$/.exec(options.headers.Authorization) ?? [];
    expect(sent).toBe(publicKeyOf(key));
    const [header, claims, signature] = token.split(".");
    expect(JSON.parse(new TextDecoder().decode(decode(claims)))).toEqual({
      aud: "https://updates.push.services.mozilla.com",
      exp: now.getTime() / 1000 + 12 * 3600,
      sub: SUBJECT,
    });
    const signed = new TextEncoder().encode(`${header}.${claims}`);
    const algorithm = { name: "ECDSA", hash: "SHA-256" };
    expect(await crypto.subtle.verify(algorithm, publicKey, decode(signature), signed)).toBe(true);
  });

  test.each([
    [404, "gone"],
    [410, "gone"],
    [302, "failed"],
    [429, "failed"],
    [500, "failed"],
  ])("a %i answer is %s", async (status, outcome) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
    const { key } = await pushKey();
    expect(await sendPush(subscription, "{}", { key, subject: SUBJECT })).toEqual({ outcome, status });
  });

  test("never contacts an address outside Mozilla's push service", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const { key } = await pushKey();
    const elsewhere = { ...subscription, endpoint: "https://example.com/x" };
    expect(await sendPush(elsewhere, "{}", { key, subject: SUBJECT })).toEqual({ outcome: "failed" });
    expect(fetched).not.toHaveBeenCalled();
  });
});
