import { hmacHex, timingSafeEqual } from "../lib/hmac.js";

const TOKEN = /^([0-9A-HJKMNP-TV-Z]{26})\.([0-9a-f]{64})$/;

/** @typedef {"confirm" | "leave"} TokenPurpose */

/** @param {string} secret @param {TokenPurpose} purpose @param {string} testerId */
const signature = (secret, purpose, testerId) => hmacHex(secret, `tester.${purpose}:${testerId}`);

/**
 * What an emailed link carries. A token for one purpose never works for the other.
 * @param {string} secret
 * @param {TokenPurpose} purpose
 * @param {string} testerId
 */
export const testerToken = async (secret, purpose, testerId) =>
  `${testerId}.${await signature(secret, purpose, testerId)}`;

/**
 * @param {string} secret
 * @param {TokenPurpose} purpose
 * @param {string} token
 * @returns {Promise<string | null>} the tester's id, or null when Engage didn't make the token for this purpose
 */
export async function readTesterToken(secret, purpose, token) {
  const match = TOKEN.exec(token);
  if (!match) return null;
  return timingSafeEqual(match[2], await signature(secret, purpose, match[1])) ? match[1] : null;
}
