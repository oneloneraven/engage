import { trackReleases } from "../google/play.js";
import { log } from "../lib/log.js";
import { partsOf } from "./parts.js";
import { isNewer } from "./versions.js";

const STALE_MS = 60 * 60_000;
const PUBLISHED = ["PUBLISHED"];
const REVIEW = ["IN_REVIEW", "QUEUED", "APPROVED_NOT_PUBLISHED"];
const REJECTED = ["NOT_APPROVED"];

/**
 * @typedef {import("../google/play.js").PlayEnv & import("../lib/log.js").LogEnv & { DB: import("../lib/db.js").Database }} PlaySignalsEnv
 * @typedef {"released" | "in-review" | "rejected" | "none" | "unknown"} AlphaStatus
 * @typedef {{ status: AlphaStatus, testers: string | null, review: string | null }} AlphaState `testers` is the version they can install, and `review` one Google hasn't let through yet
 */

/**
 * The tag a version code was built from: Deaftly's build turns v1.2.3 into 1002003.
 * @param {number} code
 */
const tagOf = code => `v${Math.floor(code / 1_000_000)}.${Math.floor(code / 1_000) % 1_000}.${code % 1_000}`;

/**
 * The newest version a track has in any of these states.
 * @param {import("../google/play.js").TrackRelease[]} releases
 * @param {string[]} states
 */
function newestIn(releases, states) {
  const codes = releases
    .filter(({ releaseLifecycleState }) =>
      states.some(state => releaseLifecycleState === `RELEASE_LIFECYCLE_STATE_${state}`),
    )
    .flatMap(({ activeArtifacts }) => (Array.isArray(activeArtifacts) ? activeArtifacts : []))
    .map(({ versionCode }) => Number(versionCode))
    .filter(code => Number.isSafeInteger(code) && code > 0);
  return codes.length ? tagOf(Math.max(...codes)) : null;
}

/**
 * Reads what Google Play has for each part that's on it. A failed read leaves the row as it was, and it goes stale.
 * @param {PlaySignalsEnv} env
 * @param {Date} now
 */
export async function refreshPlay(env, now) {
  if (!env.GOOGLE_PLAY_READ_KEY) return;
  const { results } = await env.DB.prepare("SELECT slug, parts FROM products ORDER BY slug").all();
  for (const row of results) {
    for (const { id, versions } of partsOf(row.parts)) {
      if (!versions?.play) continue;
      try {
        const [alpha, production] = await Promise.all([
          trackReleases(env, versions.play, "alpha"),
          trackReleases(env, versions.play, "production"),
        ]);
        await env.DB.prepare(
          `INSERT INTO play_versions
             (product, part, alpha_published, alpha_review, alpha_rejected, production_published, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (product, part) DO UPDATE SET alpha_published = excluded.alpha_published,
             alpha_review = excluded.alpha_review, alpha_rejected = excluded.alpha_rejected,
             production_published = excluded.production_published, checked_at = excluded.checked_at, read_error = NULL`,
        )
          .bind(
            row.slug,
            id,
            newestIn(alpha, PUBLISHED),
            newestIn(alpha, REVIEW),
            newestIn(alpha, REJECTED),
            newestIn(production, PUBLISHED),
            now.toISOString(),
          )
          .run();
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const errorName = /^google-[a-z0-9-]+$/.test(message) ? message : "unreachable";
        log(env, "warn", "play.read-failed", { product: String(row.slug), errorName });
        await env.DB.prepare("UPDATE play_versions SET read_error = ? WHERE product = ? AND part = ?")
          .bind(errorName, row.slug, id)
          .run();
      }
    }
  }
}

/**
 * Where a version stands with a part's testers. Google gives testers the newest version on their track or production,
 * so either one counts as theirs. Nothing recent from Google Play is unknown, never a guess.
 * @param {Record<string, unknown> | null | undefined} row from play_versions
 * @param {string} version
 * @param {Date} now
 * @returns {AlphaState}
 */
export function alphaStateOf(row, version, now) {
  if (!row || now.getTime() - Date.parse(String(row.checked_at)) > STALE_MS)
    return { status: "unknown", testers: null, review: null };
  const text = (/** @type {unknown} */ value) => (value == null ? null : String(value));
  const [alpha, production] = [text(row.alpha_published), text(row.production_published)];
  const testers = alpha && production ? (isNewer(production, alpha) ? production : alpha) : (alpha ?? production);
  const review = text(row.alpha_review);
  if (testers && !isNewer(version, testers)) return { status: "released", testers, review };
  if (review) return { status: "in-review", testers, review };
  return { status: row.alpha_rejected === version ? "rejected" : "none", testers, review };
}
