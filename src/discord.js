import { log } from "./lib/log.js";
import { namedSecret } from "./lib/secrets.js";

const LABELS = { issue: "New issue", feedback: "New feedback", email: "New email", reply: "New reply" };
const RELEASE_LABEL = "Release waiting";
const TESTER_LABEL = "Tester to add";
const TESTER_LEFT_LABEL = "Tester to take off the list";
const ALPHA_REJECTED_LABEL = "Google rejected the Alpha";
const NOT_TOLD_LABEL = "New version email not sent to every tester";

/**
 * Content-free: the kind, the product and a link behind Access. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {{ kind: 'issue' | 'feedback' | 'email' | 'reply', itemId: string }} n
 * @returns {Promise<void>}
 */
export async function notifyNew(env, product, { kind, itemId }) {
  await send(env, product, `**${LABELS[kind]}** · ${product.name}\nhttps://${env.ADMIN_HOST}/items/${itemId}`);
}

/**
 * Content-free, like {@link notifyNew}: that a release waits, the product and a link behind Access. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {string} releaseId
 * @returns {Promise<void>}
 */
export async function notifyRelease(env, product, releaseId) {
  await send(env, product, `**${RELEASE_LABEL}** · ${product.name}\nhttps://${env.ADMIN_HOST}/releases/${releaseId}`);
}

/**
 * Content-free, like {@link notifyNew}: that somebody confirmed a sign-up to test, and never who. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @returns {Promise<void>}
 */
export async function notifyTester(env, product) {
  await send(env, product, `**${TESTER_LABEL}** · ${product.name}\nhttps://${env.ADMIN_HOST}/${product.route}/testers`);
}

/**
 * Content-free, like {@link notifyNew}: that a tester left and is still on the store's list, and never who. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @returns {Promise<void>}
 */
export async function notifyTesterLeft(env, product) {
  await send(
    env,
    product,
    `**${TESTER_LEFT_LABEL}** · ${product.name}\nhttps://${env.ADMIN_HOST}/${product.route}/testers`,
  );
}

/**
 * Content-free, like {@link notifyNew}: that Google rejected a version sent to the closed test. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {string} version
 * @returns {Promise<void>}
 */
export async function notifyAlphaRejected(env, product, version) {
  await send(
    env,
    product,
    `**${ALPHA_REJECTED_LABEL}** · ${product.name} ${version}\nhttps://${env.ADMIN_HOST}/${product.route}`,
  );
}

/**
 * Content-free, like {@link notifyNew}: that some testers couldn't be emailed about a version, and never who. Never throws.
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {string} version
 * @returns {Promise<void>}
 */
export async function notifyTestersNotTold(env, product, version) {
  await send(
    env,
    product,
    `**${NOT_TOLD_LABEL}** · ${product.name} ${version}\nhttps://${env.ADMIN_HOST}/${product.route}/testers`,
  );
}

/**
 * @param {{ ADMIN_HOST?: string, APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {string} content
 */
async function send(env, product, content) {
  const webhook = namedSecret(env, product.discordSecret);
  if (!webhook) {
    log(env, "warn", "discord.skipped", { product: product.slug });
    return;
  }
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) log(env, "warn", "discord.failed", { product: product.slug, status: response.status });
  } catch (error) {
    log(env, "warn", "discord.failed", {
      product: product.slug,
      errorName: error instanceof Error ? error.name : "unknown",
    });
  }
}
