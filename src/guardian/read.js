import { guardianConfigured } from "./client.js";

const ORG = "oneloneraven";
const STALE_RESULT_MS = 36 * 3_600_000;
const STALE_SNAPSHOT_MS = 30 * 60_000;
/** Guardian's targets that aren't repositories, by the name they're shown under. @type {Record<string, string>} */
const NOT_REPOSITORIES = { organisation: "Organisation", cloudflare: "Cloudflare account", coraxia: "Coraxia" };

/**
 * @typedef {{ status: string, reason: string, link: string | null, fix: import("./client.js").GuardianFix | null, exceptionPath: string | null }} StoredCell
 * @typedef {{ id: string, title: string, reason: string, fix: import("./client.js").GuardianFix | null, exceptionPath: string | null }} FailingCheck
 * @typedef {{ repo: string, name: string, url: string | null, product: string | null, checkedAt: string, lastCheckedAt: string, stale: boolean, failing: number, cells: Record<string, StoredCell> }} RepositoryResult
 * @typedef {{ repo: string, name: string, failing: number, stale: boolean, checks: FailingCheck[] }} FailingRepository
 * @typedef {{
 *   connected: boolean,
 *   standard: string | null,
 *   refreshedAt: string | null,
 *   stale: boolean,
 *   lastError: { at: string, error: string } | null,
 *   checks: { id: string, title: string }[],
 *   repositories: RepositoryResult[],
 * }} Guardian
 */

/**
 * @param {string} checkedAt
 * @param {Date} now
 */
const tooOld = (checkedAt, now) => now.getTime() - Date.parse(checkedAt) > STALE_RESULT_MS;

/**
 * Which product each repository belongs to, by its lower-cased name, and the products' order.
 * @param {{ DB: import("../lib/db.js").Database }} env
 */
async function owners(env) {
  const [products, gated] = await Promise.all([
    env.DB.prepare("SELECT slug, issue_repo, site_repo FROM products ORDER BY slug").all(),
    env.DB.prepare("SELECT repo, product FROM release_repos").all(),
  ]);
  /** @type {Map<string, string>} */
  const byRepo = new Map();
  for (const row of products.results)
    for (const repo of [row.issue_repo, row.site_repo])
      if (repo) byRepo.set(String(repo).toLowerCase(), String(row.slug));
  for (const row of gated.results) byRepo.set(String(row.repo).toLowerCase(), String(row.product));
  return { byRepo, order: products.results.map(row => String(row.slug)) };
}

/**
 * Guardian's last results as the Repositories pages show them: grouped by product in registry order and then those with
 * no product. A target Guardian doesn't check for a check shows as not applying. Guardian's
 * organisation-wide and service targets sit among the repositories with no product, with nothing to link to on GitHub.
 * @param {{ DB: import("../lib/db.js").Database } & import("./client.js").GuardianEnv} env
 * @param {Date} now
 * @returns {Promise<Guardian>}
 */
export async function readGuardian(env, now) {
  const connected = guardianConfigured(env);
  if (!connected)
    return {
      connected,
      standard: null,
      refreshedAt: null,
      stale: false,
      lastError: null,
      checks: [],
      repositories: [],
    };
  const [snapshot, rows, { byRepo, order }] = await Promise.all([
    env.DB.prepare(
      "SELECT standard_version, refreshed_at, attempted_at, error FROM guardian_snapshot WHERE id = 1",
    ).first(),
    env.DB.prepare(
      "SELECT target, check_id, title, status, reason, link, checked_at, fix_kind, fix_path, exception_path FROM guardian_results",
    ).all(),
    owners(env),
  ]);
  /** @type {Map<string, string>} */
  const titles = new Map();
  /** @type {Map<string, RepositoryResult>} */
  const repositories = new Map();
  for (const row of rows.results) {
    const target = String(row.target);
    const repo = Object.hasOwn(NOT_REPOSITORIES, target) ? target : `${ORG}/${target}`;
    titles.set(String(row.check_id), String(row.title));
    const entry = repositories.get(repo) ?? {
      repo,
      name: NOT_REPOSITORIES[repo] ?? target,
      url: repo === target ? null : `https://github.com/${repo}`,
      product: byRepo.get(repo.toLowerCase()) ?? null,
      checkedAt: String(row.checked_at),
      lastCheckedAt: String(row.checked_at),
      stale: false,
      failing: 0,
      cells: {},
    };
    entry.cells[String(row.check_id)] = {
      status: String(row.status),
      reason: String(row.reason),
      link: row.link == null ? null : String(row.link),
      fix: row.fix_path == null ? null : { kind: String(row.fix_kind), path: String(row.fix_path) },
      exceptionPath: row.exception_path == null ? null : String(row.exception_path),
    };
    if (String(row.checked_at) < entry.checkedAt) entry.checkedAt = String(row.checked_at);
    if (String(row.checked_at) > entry.lastCheckedAt) entry.lastCheckedAt = String(row.checked_at);
    if (row.status === "fail") entry.failing++;
    repositories.set(repo, entry);
  }
  const checks = [...titles].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title));
  const rank = (/** @type {string | null} */ product) => (product === null ? order.length : order.indexOf(product));
  const sorted = [...repositories.values()]
    .map(entry => {
      for (const { id } of checks)
        entry.cells[id] ??= { status: "n/a", reason: "Doesn't apply", link: null, fix: null, exceptionPath: null };
      return { ...entry, stale: tooOld(entry.checkedAt, now) };
    })
    .sort((a, b) => rank(a.product) - rank(b.product) || a.name.localeCompare(b.name));
  const refreshedAt = snapshot?.refreshed_at == null ? null : String(snapshot.refreshed_at);
  return {
    connected,
    standard: snapshot?.standard_version == null ? null : String(snapshot.standard_version),
    refreshedAt,
    stale: refreshedAt !== null && now.getTime() - Date.parse(refreshedAt) > STALE_SNAPSHOT_MS,
    lastError: snapshot?.error ? { at: String(snapshot.attempted_at), error: String(snapshot.error) } : null,
    checks,
    repositories: sorted,
  };
}

/**
 * The repositories with a failing check, each once with its failing checks, by the product that owns them and with no
 * product, and every product with a repository Guardian checks. `stale` covers
 * both ways Guardian can go quiet: Engage can't read it, or it still answers but its sweep has stopped. The sweep is
 * judged by most repositories' newest check: a push still rechecks one, and a deleted repository or a check Guardian
 * no longer runs keeps its last result for good.
 * @param {{ DB: import("../lib/db.js").Database } & import("./client.js").GuardianEnv} env
 * @param {Date} now
 * @returns {Promise<{ connected: boolean, byProduct: Record<string, FailingRepository[]>, noProduct: FailingRepository[], products: string[], total: number, checked: number, stale: boolean, standard: string | null, refreshedAt: string | null }>}
 */
export async function failingRepositories(env, now) {
  const guardian = await readGuardian(env, now);
  const { connected, repositories, checks, standard, refreshedAt } = guardian;
  /** @type {Record<string, FailingRepository[]>} */
  const byProduct = {};
  /** @type {FailingRepository[]} */
  const noProduct = [];
  let total = 0;
  for (const { repo, name, product, failing, stale, cells } of repositories) {
    if (!failing) continue;
    total++;
    const failed = checks
      .filter(({ id }) => cells[id].status === "fail")
      .map(({ id, title }) => {
        const { reason, fix, exceptionPath } = cells[id];
        return { id, title, reason, fix, exceptionPath };
      });
    const entry = { repo, name, failing, stale, checks: failed };
    if (product === null) noProduct.push(entry);
    else byProduct[product] = [...(byProduct[product] ?? []), entry];
  }
  const swept = repositories.filter(repository => repository.url !== null);
  const checked = swept.length;
  const stale =
    guardian.stale || swept.filter(repository => tooOld(repository.lastCheckedAt, now)).length > checked / 2;
  const products = [...new Set(repositories.flatMap(({ product }) => product ?? []))];
  return { connected, byProduct, noProduct, products, total, checked, stale, standard, refreshedAt };
}
