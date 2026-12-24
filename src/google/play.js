import { signJwt } from "../lib/jwt.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const TIMEOUT_MS = 10_000;
const TOKEN_MARGIN_MS = 5 * 60_000;
const REASON = /^[A-Za-z_]{1,60}$/;

/**
 * @typedef {{ GOOGLE_PLAY_READ_KEY?: string }} PlayEnv the JSON key of a service account that can only read
 * @typedef {{ releaseLifecycleState?: unknown, activeArtifacts?: { versionCode?: unknown }[] }} TrackRelease
 */

/** @type {Map<string, { token: string, expiresAt: number }>} */
const tokens = new Map();

export const clearPlayTokens = () => tokens.clear();

/**
 * Google's own code for a failure, such as SERVICE_DISABLED, as a suffix for ours. Its messages are never used.
 * @param {Response} response
 * @returns {Promise<string>} empty when it gives none
 */
async function reasonFor(response) {
  /** @type {any} */
  const body = await response.json().catch(() => null);
  const error = body?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const codes = [details.find((/** @type {any} */ detail) => detail?.reason)?.reason, error?.errors?.[0]?.reason];
  const code = [...codes, error?.status, error].find(value => typeof value === "string" && REASON.test(value));
  return code
    ? `-${code
        .replace(/([a-z])([A-Z])/g, "$1-$2")
        .replaceAll("_", "-")
        .toLowerCase()}`
    : "";
}

/** @param {string} url @param {RequestInit} init */
async function call(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`google-${response.status}${await reasonFor(response)}`);
  // A track with no releases can come back with no body at all.
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

/** @param {PlayEnv} env @param {number} now */
async function accessToken(env, now) {
  /** @type {{ client_email?: unknown, private_key?: unknown }} */
  let account;
  try {
    account = JSON.parse(String(env.GOOGLE_PLAY_READ_KEY));
  } catch {
    throw new Error("google-key-invalid");
  }
  const { client_email: email, private_key: key } = account ?? {};
  if (typeof email !== "string" || typeof key !== "string") throw new Error("google-key-invalid");
  const cached = tokens.get(email);
  if (cached && cached.expiresAt - TOKEN_MARGIN_MS > now) return cached.token;
  const iat = Math.floor(now / 1000);
  const assertion = await signJwt({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 600 }, key);
  const body = await call(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (typeof body.access_token !== "string") throw new Error("google-token-missing");
  tokens.set(email, { token: body.access_token, expiresAt: now + Number(body.expires_in ?? 0) * 1000 });
  return body.access_token;
}

/**
 * The releases on one of an app's tracks, newest state only: Google leaves out any that are obsolete.
 * @param {PlayEnv} env
 * @param {string} app the package name
 * @param {"alpha" | "production"} track
 * @returns {Promise<TrackRelease[]>}
 */
export async function trackReleases(env, app, track) {
  const token = await accessToken(env, Date.now());
  const url = `${API}/applications/${encodeURIComponent(app)}/tracks/${track}/releases`;
  const { releases } = await call(url, { headers: { Authorization: `Bearer ${token}` } });
  return Array.isArray(releases) ? releases : [];
}
