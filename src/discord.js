import { log } from "./lib/log.js";
import { namedSecret } from "./lib/secrets.js";

/**
 * Posts to a product's Discord channel. Never throws.
 * @param {{ APP_ENV?: string, RELEASE_VERSION?: string }} env
 * @param {import("./registry.js").Product} product
 * @param {string} content
 * @returns {Promise<void>}
 */
export async function sendDiscord(env, product, content) {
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
