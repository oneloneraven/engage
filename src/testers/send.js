import { errorCode } from "../email/outbound.js";
import { log } from "../lib/log.js";
import { namedSecret } from "../lib/secrets.js";
import { recordAudit } from "../audit.js";
import { confirmEmail, invitationEmail, newVersionEmail } from "./emails.js";
import { markAdded, unmarkInvited } from "./store.js";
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
 * Invites the testers the owner has just added to the store's list. One whose email fails can be tried again.
 * @param {SendEnv} env
 * @param {Product} product
 * @param {string[]} ids
 * @param {string} actor
 * @returns {Promise<{ invited: number, failed: number }>}
 */
export async function inviteTesters(env, product, ids, actor) {
  const secret = tokenSecret(env);
  const added = await markAdded(env, product.slug, ids);
  let failed = 0;
  for (const { id, googleEmail, contactEmail } of added) {
    const leaveUrl = linkTo(product, "leave", await testerToken(secret, "leave", id));
    try {
      await send(
        env,
        product,
        contactEmail ?? googleEmail,
        invitationEmail({ joinUrl: String(product.testersJoinUrl), leaveUrl }),
      );
    } catch {
      failed += 1;
      await unmarkInvited(env, id);
      continue;
    }
    await recordAudit(env, { actor, action: "tester.invited", targetType: "tester", targetId: id });
  }
  return { invited: added.length - failed, failed };
}

/**
 * Tells a tester that a new version is ready.
 * @param {SendEnv} env
 * @param {Product} product
 * @param {{ id: string, googleEmail: string, contactEmail: string | null }} tester
 * @param {{ version: string, changes: string[], app: string }} release `app` is its package name on Google Play
 * @returns {Promise<void>}
 */
export async function sendNewVersionEmail(env, product, { id, googleEmail, contactEmail }, { version, changes, app }) {
  const leaveUrl = linkTo(product, "leave", await testerToken(tokenSecret(env), "leave", id));
  const updateUrl = `https://play.google.com/store/apps/details?id=${app}`;
  await send(env, product, contactEmail ?? googleEmail, newVersionEmail({ version, changes, updateUrl, leaveUrl }));
}

/**
 * Sends the owner a copy of each email testers get, with made-up changes, and confirm and leave links that do nothing.
 * @param {SendEnv} env
 * @param {Product} product
 * @param {string} to
 * @returns {Promise<void>}
 */
export async function sendTestEmails(env, product, to) {
  const leaveUrl = linkTo(product, "leave", "test");
  await send(env, product, to, confirmEmail({ confirmUrl: linkTo(product, "confirm", "test"), leaveUrl }));
  await send(env, product, to, invitationEmail({ joinUrl: String(product.testersJoinUrl), leaveUrl }));
  await send(
    env,
    product,
    to,
    newVersionEmail({
      version: "v1.0.0",
      changes: ["This is where the first change goes.", "This is where the second one goes."],
      updateUrl: "https://play.google.com/store/apps/details?id=com.oneloneraven.deaftly",
      leaveUrl,
    }),
  );
}
