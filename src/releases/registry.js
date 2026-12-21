/**
 * @typedef {{ repo: string, product: string, environments: string[] }} GatedRepo
 */

/** @param {Record<string, unknown>} row @returns {GatedRepo} */
function toGatedRepo(row) {
  return {
    repo: String(row.repo),
    product: String(row.product),
    environments: JSON.parse(String(row.environments)),
  };
}

/**
 * The gate's entry for a repository, or null when Engage doesn't gate it. Repository names compare case-insensitively.
 * @param {{ DB: import("../lib/db.js").Database }} env
 * @param {string} repo
 * @returns {Promise<GatedRepo | null>}
 */
export async function gatedRepo(env, repo) {
  const row = await env.DB.prepare("SELECT * FROM release_repos WHERE lower(repo) = lower(?)").bind(repo).first();
  return row ? toGatedRepo(row) : null;
}

/**
 * @param {{ DB: import("../lib/db.js").Database }} env
 * @returns {Promise<GatedRepo[]>}
 */
export async function listGatedRepos(env) {
  const { results } = await env.DB.prepare("SELECT * FROM release_repos ORDER BY repo").all();
  return results.map(toGatedRepo);
}
