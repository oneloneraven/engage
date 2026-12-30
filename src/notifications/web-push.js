const PUSH_ORIGIN = "https://updates.push.services.mozilla.com";
const KEEP_FOR_SECONDS = 24 * 3600;
const TOKEN_SECONDS = 12 * 3600;
const RECORD_SIZE = 4096;
const TIMEOUT_MS = 10_000;
const CURVE = { name: "ECDH", namedCurve: "P-256" };
const encoder = new TextEncoder();

/**
 * @typedef {{ endpoint: string, p256dh: string, auth: string }} Subscription
 * @typedef {{ salt: Uint8Array<ArrayBuffer>, sender: CryptoKeyPair }} Randomness
 * @typedef {"sent" | "gone" | "failed"} Outcome gone means the browser's registration has ended
 */

/** @param {Uint8Array | ArrayBuffer} bytes */
const encode = bytes =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** @param {string} text */
const decode = text => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));

/** @param {(Uint8Array | ArrayBuffer)[]} parts */
const join = (...parts) => new Uint8Array(parts.flatMap(part => [...new Uint8Array(part)]));

/**
 * Whether this is an address at Mozilla's push service, the only place Engage sends to.
 * @param {string} endpoint
 */
export function isPushAddress(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.origin === PUSH_ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Whether these are a browser's keys: a point on the curve and a 16-byte secret.
 * @param {{ p256dh: string, auth: string }} keys
 */
export async function areBrowserKeys({ p256dh, auth }) {
  try {
    await crypto.subtle.importKey("raw", decode(p256dh), CURVE, false, []);
    return decode(auth).length === 16;
  } catch {
    return false;
  }
}

/**
 * @param {Uint8Array<ArrayBuffer>} secret
 * @param {Uint8Array<ArrayBuffer>} salt
 * @param {Uint8Array<ArrayBuffer>} info
 * @param {number} length in bytes
 */
async function derive(secret, salt, info, length) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** @returns {Promise<Randomness>} */
const fresh = async () => ({
  salt: crypto.getRandomValues(new Uint8Array(16)),
  sender: /** @type {CryptoKeyPair} */ (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])),
});

/**
 * Encrypts a message so that only this browser can read it (RFC 8291).
 * @param {string} message
 * @param {{ p256dh: string, auth: string }} keys
 * @param {Randomness} [randomness] new for every message; only a test passes its own
 */
export async function encrypt(message, { p256dh, auth }, randomness) {
  const { salt, sender } = randomness ?? (await fresh());
  const browserKey = decode(p256dh);
  const senderKey = /** @type {ArrayBuffer} */ (await crypto.subtle.exportKey("raw", sender.publicKey));
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await crypto.subtle.importKey("raw", browserKey, CURVE, false, []) },
    sender.privateKey,
    256,
  );
  const secret = await derive(
    new Uint8Array(shared),
    decode(auth),
    join(encoder.encode("WebPush: info\0"), browserKey, senderKey),
    32,
  );
  const contentKey = await derive(secret, salt, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await derive(secret, salt, encoder.encode("Content-Encoding: nonce\0"), 12);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]),
    join(encoder.encode(message), new Uint8Array([2])),
  );
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return join(salt, recordSize, new Uint8Array([senderKey.byteLength]), senderKey, encrypted);
}

/**
 * The public half of Engage's push key, as a browser wants it when it registers.
 * @param {string} key the private key, as a JWK
 */
export function publicKeyOf(key) {
  const { x, y } = JSON.parse(key);
  return encode(join(new Uint8Array([4]), decode(x), decode(y)));
}

/**
 * Says the message is from Engage (RFC 8292).
 * @param {string} key
 * @param {string} subject
 * @param {Date} now
 */
async function authorization(key, subject, now) {
  const claims = { aud: PUSH_ORIGIN, exp: Math.floor(now.getTime() / 1000) + TOKEN_SECONDS, sub: subject };
  const unsigned = [{ typ: "JWT", alg: "ES256" }, claims]
    .map(part => encode(encoder.encode(JSON.stringify(part))))
    .join(".");
  const { kty, crv, x, y, d } = JSON.parse(key);
  const signer = await crypto.subtle.importKey(
    "jwk",
    { kty, crv, x, y, d },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signer, encoder.encode(unsigned));
  return `vapid t=${unsigned}.${encode(signature)}, k=${publicKeyOf(key)}`;
}

/**
 * Sends one message to one browser. Redirects are refused, so it only ever reaches Mozilla's push service.
 * @param {Subscription} subscription
 * @param {string} message
 * @param {{ key: string, subject: string, now?: Date }} options
 * @returns {Promise<{ outcome: Outcome, status?: number }>}
 */
export async function sendPush(subscription, message, { key, subject, now = new Date() }) {
  if (!isPushAddress(subscription.endpoint)) return { outcome: "failed" };
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      Authorization: await authorization(key, subject, now),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(KEEP_FOR_SECONDS),
    },
    body: await encrypt(message, subscription),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.ok) return { outcome: "sent" };
  return { outcome: [404, 410].includes(response.status) ? "gone" : "failed", status: response.status };
}
