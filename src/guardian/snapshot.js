import { log } from "../lib/log.js";
import { GuardianUnavailable, guardianConfigured, guardianResults } from "./client.js";

/**
 * @typedef {{ DB: import("../lib/db.js").Database } & import("./client.js").GuardianEnv & { APP_ENV?: string, RELEASE_VERSION?: string }} SnapshotEnv
 */

/**
 * Copies Guardian's results into D1, so Home's counts never wait on Guardian. When Guardian can't be read, the last
 * copy stays and the attempt records why. Does nothing until Guardian is configured.
 * @param {SnapshotEnv} env
 * @param {Date} now
 */
export async function refreshGuardian(env, now) {
  if (!guardianConfigured(env)) return;
  const at = now.toISOString();
  let answer;
  try {
    answer = await guardianResults(env);
  } catch (error) {
    const reason = error instanceof GuardianUnavailable ? error.message : "unreachable";
    log(env, "warn", `guardian.${reason}`);
    await env.DB.prepare(
      `INSERT INTO guardian_snapshot (id, attempted_at, error) VALUES (1, ?1, ?2)
       ON CONFLICT (id) DO UPDATE SET attempted_at = excluded.attempted_at, error = excluded.error`,
    )
      .bind(at, reason)
      .run();
    return;
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM guardian_results"),
    ...answer.results.map(row =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO guardian_results
          (target, check_id, title, status, reason, link, checked_at, fix_kind, fix_path, exception_path)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        row.target,
        row.check,
        row.title,
        row.status,
        row.reason,
        row.link,
        row.checkedAt,
        row.fix?.kind ?? null,
        row.fix?.path ?? null,
        row.exceptionPath,
      ),
    ),
    env.DB.prepare(
      `INSERT INTO guardian_snapshot (id, standard_version, refreshed_at, attempted_at, error) VALUES (1, ?1, ?2, ?2, NULL)
       ON CONFLICT (id) DO UPDATE SET standard_version = excluded.standard_version, refreshed_at = excluded.refreshed_at,
         attempted_at = excluded.attempted_at, error = NULL`,
    ).bind(answer.standard, at),
  ]);
}
