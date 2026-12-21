import { githubCall, installationToken } from "../github/app.js";
import { log } from "../lib/log.js";
import { partsOf } from "./parts.js";

const TIMEOUT_MS = 3_000;
const ENVIRONMENTS = new Set(["production", "beta"]);
const VERSION = /^[A-Za-z0-9._+-]{1,64}$/;

/**
 * @typedef {Parameters<typeof installationToken>[0] & { DB: import("../lib/db.js").Database, APP_ENV?: string, RELEASE_VERSION?: string }} VersionsEnv
 * @typedef {{ name: string, healthUrl: string }} Environment
 */

/**
 * @param {unknown} raw
 * @returns {Environment[]}
 */
function environmentsOf(raw) {
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      entry =>
        ENVIRONMENTS.has(entry?.name) &&
        typeof entry.healthUrl === "string" &&
        URL.canParse(entry.healthUrl) &&
        new URL(entry.healthUrl).protocol === "https:",
    );
  } catch {
    return [];
  }
}

/**
 * The version a health endpoint reports, or null when it can't be trusted. It's shown in the UI, so it's held to a
 * short, plain pattern.
 * @param {string} url
 * @returns {Promise<string | null>}
 */
async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const body = /** @type {{ version?: unknown }} */ (await response.json());
    return typeof body.version === "string" && VERSION.test(body.version) ? body.version : null;
  } catch {
    return null;
  }
}

/**
 * @typedef {{ tag_name?: unknown, draft?: unknown, prerelease?: unknown, assets?: { name?: unknown }[] }} GithubRelease
 */

/** @param {unknown} tag @returns {string | null} */
const versionTag = tag => (typeof tag === "string" && VERSION.test(tag) ? tag : null);

/**
 * A part's beta is its newest release that isn't a draft, is a pre-release and carries an APK, so only builds that can
 * reach testers count. Its production is the latest release.
 * @param {GithubRelease[]} releases newest first
 * @param {GithubRelease | null} latest
 * @returns {{ beta: string | null, production: string | null }}
 */
export function partVersionsOf(releases, latest) {
  const candidate = releases.find(
    release =>
      release.draft !== true &&
      release.prerelease === true &&
      Array.isArray(release.assets) &&
      release.assets.some(asset => typeof asset?.name === "string" && asset.name.endsWith(".apk")) &&
      versionTag(release.tag_name),
  );
  return { beta: versionTag(candidate?.tag_name), production: versionTag(latest?.tag_name) };
}

/**
 * Reads a part's versions from its repository's GitHub Releases. A failed read gives null, so the stored rows stay.
 * @param {VersionsEnv} env
 * @param {string} product
 * @param {string} part
 * @param {string} repo
 * @returns {Promise<{ beta: string | null, production: string | null } | null>}
 */
async function readPartVersions(env, product, part, repo) {
  try {
    const token = await installationToken(env, repo.split("/")[0]);
    const releases = /** @type {GithubRelease[]} */ (
      await githubCall("GET", `/repos/${repo}/releases?per_page=30`, token)
    );
    const latest = /** @type {GithubRelease | null} */ (
      await githubCall("GET", `/repos/${repo}/releases/latest`, token).catch(error => {
        if (error instanceof Error && error.message === "github-404") return null;
        throw error;
      })
    );
    return partVersionsOf(Array.isArray(releases) ? releases : [], latest);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    log(env, "warn", "versions.releases-failed", {
      product,
      part,
      errorName: /^github-[a-z0-9-]+$/.test(message) ? message : "unreachable",
    });
    return null;
  }
}

/**
 * Reads each product environment's health endpoint and each part's GitHub Releases, and records their versions. A
 * failed read leaves the row as it was, so a beta that's briefly down keeps its version and "since".
 * @param {VersionsEnv} env
 * @param {Date} now
 */
export async function refreshVersions(env, now) {
  const products = await env.DB.prepare("SELECT slug, environments, parts FROM products ORDER BY slug").all();
  const targets = products.results.flatMap(row =>
    environmentsOf(row.environments).map(environment => ({ product: String(row.slug), ...environment })),
  );
  const partTargets = products.results.flatMap(row =>
    partsOf(row.parts)
      .filter(part => part.versions)
      .map(part => ({ product: String(row.slug), part: part.id, repo: String(part.versions?.repo) })),
  );
  const [seen, partsSeen] = await Promise.all([
    Promise.all(targets.map(async target => ({ ...target, version: await probe(target.healthUrl) }))),
    Promise.all(
      partTargets.map(async target => ({
        ...target,
        versions: await readPartVersions(env, target.product, target.part, target.repo),
      })),
    ),
  ]);

  const at = now.toISOString();
  const upsert = env.DB.prepare(
    `INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (product, part, environment) DO UPDATE SET
       first_seen = CASE WHEN deployed_versions.version = excluded.version THEN deployed_versions.first_seen
                         ELSE excluded.first_seen END,
       version = excluded.version, last_seen = excluded.last_seen`,
  );
  const statements = [];
  for (const { product, name, version } of seen) {
    if (version === null) {
      log(env, "warn", "versions.probe-failed", { product });
      continue;
    }
    statements.push(upsert.bind(product, "", name, version, at, at));
  }
  for (const { product, part, versions } of partsSeen) {
    if (!versions) continue;
    for (const [environment, version] of /** @type {const} */ ([
      ["beta", versions.beta],
      ["production", versions.production],
    ])) {
      if (version !== null) statements.push(upsert.bind(product, part, environment, version, at, at));
      else if (environment === "beta")
        statements.push(
          env.DB.prepare("DELETE FROM deployed_versions WHERE product = ? AND part = ? AND environment = 'beta'").bind(
            product,
            part,
          ),
        );
    }
  }
  if (statements.length) await env.DB.batch(statements);
}
