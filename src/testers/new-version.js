import { recordAudit } from "../audit.js";
import { notifyAlphaRejected, notifyTestersNotTold } from "../notifications/notify.js";
import { log } from "../lib/log.js";
import { getProduct } from "../registry.js";
import { alphaChanges } from "../releases/alpha-changes.js";
import { partsOf } from "../signals/parts.js";
import { sendNewVersionEmail } from "./send.js";
import { claimToTell, testersToTell, unclaimToTell } from "./store.js";

const ACTOR = "engage";
const TRY_FOR_MS = 24 * 60 * 60_000;

/**
 * @typedef {import("./send.js").SendEnv & import("../releases/alpha-changes.js").AlphaChangesEnv & Parameters<typeof notifyAlphaRejected>[0]} NewVersionEnv
 * @typedef {{ product: import("../registry.js").Product, part: string, version: string }} Notice
 */

/**
 * Emails testers about a version once Google Play has it in the closed test, and tells the owner if Google rejects one.
 * A version nobody would notice sends nothing. What fails is tried again for a day, then the owner is told.
 * @param {NewVersionEnv} env
 * @param {Date} now
 */
export async function tellTesters(env, now) {
  const { results } = await env.DB.prepare(
    "SELECT product, part, alpha_published, alpha_rejected FROM play_versions ORDER BY product, part",
  ).all();
  for (const row of results) {
    const product = await getProduct(env, String(row.product));
    if (!product?.testersUrl) continue;
    const part = String(row.part);
    if (row.alpha_rejected) await tellOwnerRejected(env, { product, part, version: String(row.alpha_rejected) }, now);
    if (row.alpha_published) await announce(env, { product, part, version: String(row.alpha_published) }, now);
  }
}

/** @param {NewVersionEnv} env @param {Notice} notice @param {Date} now */
async function tellOwnerRejected(env, { product, part, version }, now) {
  const news = await env.DB.prepare(
    `INSERT INTO alpha_notices (product, part, version, rejected_at) VALUES (?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET rejected_at = excluded.rejected_at WHERE rejected_at IS NULL RETURNING version`,
  )
    .bind(product.slug, part, version, now.toISOString())
    .first();
  if (news) await notifyAlphaRejected(env, product, version);
}

/** @param {NewVersionEnv} env @param {Notice} notice @param {Date} now */
async function announce(env, { product, part, version }, now) {
  const notice = await env.DB.prepare(
    `INSERT INTO alpha_notices (product, part, version, live_at) VALUES (?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET live_at = COALESCE(live_at, excluded.live_at) RETURNING live_at, finished_at`,
  )
    .bind(product.slug, part, version, now.toISOString())
    .first();
  if (!notice || notice.finished_at) return;
  const liveAt = String(notice.live_at);

  /** @type {"sent" | "failed" | "none"} */
  let outcome = "failed";
  try {
    outcome = await emailTesters(env, { product, part, version }, liveAt);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    log(env, "warn", "tester.new-version-failed", {
      product: product.slug,
      errorName: /^[a-z0-9-]+$/.test(message) ? message : "unreachable",
    });
  }
  if (outcome === "failed" && now.getTime() - Date.parse(liveAt) < TRY_FOR_MS) return;

  const finished = await env.DB.prepare(
    "UPDATE alpha_notices SET finished_at = ?, outcome = ? WHERE product = ? AND part = ? AND version = ? AND finished_at IS NULL RETURNING version",
  )
    .bind(now.toISOString(), outcome, product.slug, part, version)
    .first();
  if (finished && outcome === "failed") await notifyTestersNotTold(env, product, version);
}

/**
 * @param {NewVersionEnv} env
 * @param {Notice} notice
 * @param {string} liveAt
 * @returns {Promise<"sent" | "failed" | "none">} failed when anyone who should have been emailed hasn't been
 */
async function emailTesters(env, { product, part, version }, liveAt) {
  const testers = await testersToTell(env, product.slug, version, liveAt);
  if (!testers.length) return "none";
  const row = await env.DB.prepare("SELECT parts FROM products WHERE slug = ?").bind(product.slug).first();
  const source = partsOf(row?.parts).find(({ id }) => id === part)?.versions;
  if (!source?.play) throw new Error("no-release-source");
  const changes = await alphaChanges(env, source.repo, version);
  if (!changes.length) return "none";

  let sent = 0;
  let failed = 0;
  for (const tester of testers) {
    if (!(await claimToTell(env, tester.id, version))) continue;
    try {
      await sendNewVersionEmail(env, product, tester, { version, changes, app: source.play });
      sent += 1;
    } catch {
      failed += 1;
      await unclaimToTell(env, tester.id);
    }
  }
  if (sent) {
    await recordAudit(env, {
      actor: ACTOR,
      action: "testers.told",
      targetType: "product",
      targetId: product.slug,
      detail: { version, sent },
    });
  }
  if (failed) return "failed";
  return sent ? "sent" : "none";
}
