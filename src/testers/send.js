import { errorCode } from "../email/outbound.js";
import { log } from "../lib/log.js";
import { namedSecret } from "../lib/secrets.js";
import { confirmEmail } from "./emails.js";
import { testerToken } from "./tokens.js";

/** @typedef {import("../email/outbound.js").OutboundEnv} SendEnv */
/** @typedef {import("../registry.js").Product} Product */

/** @param {SendEnv} env */
export function tokenSecret(env) {
  const secret = namedSecret(env, "REPLY_ADDRESS_SECRET");
  if (!secret) throw new Error("reply-secret-missing");
  return secret;
}

/**
 * The page an emailed link opens. The token follows the `#`, so it never reaches a server's request logs.
 * @param {Product} product
 * @param {import("./tokens.js").TokenPurpose} purpose
 * @param {string} token
 */
const linkTo = (product, purpose, token) => new URL(`${purpose}/#${token}`, String(product.testersUrl)).href;

/**
 * @param {SendEnv} env
 * @param {Product} product
 * @param {string} to
 * @param {import("./emails.js").Email} email
 */
async function send(env, product, to, email) {
  try {
    await env.EMAIL.send({ from: { email: `hello@${product.emailDomain}`, name: product.name }, to, ...email });
  } catch (error) {
    log(env, "error", "tester.email-failed", { product: product.slug, errorName: errorCode(error) });
    throw new Error("tester-email-failed");
  }
}

/**
 * Emails the link that confirms a sign-up.
 * @param {SendEnv} env
 * @param {Product} product
 * @param {string} testerId
 * @param {string} to
 * @returns {Promise<void>}
 */
export async function sendConfirmEmail(env, product, testerId, to) {
  const secret = tokenSecret(env);
  const email = confirmEmail({
    confirmUrl: linkTo(product, "confirm", await testerToken(secret, "confirm", testerId)),
    leaveUrl: linkTo(product, "leave", await testerToken(secret, "leave", testerId)),
  });
  await send(env, product, to, email);
}

/**
 * Sends the owner a copy of each email testers get, with links that do nothing.
 * @param {SendEnv} env
 * @param {Product} product
 * @param {string} to
 * @returns {Promise<void>}
 */
export async function sendTestEmails(env, product, to) {
  const links = { confirmUrl: linkTo(product, "confirm", "test"), leaveUrl: linkTo(product, "leave", "test") };
  await send(env, product, to, confirmEmail(links));
}
