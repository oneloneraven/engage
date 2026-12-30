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
 * @typedef {{ tag_name?: unknown, draft?: unknown, prerelease?: unknown, published_at?: unknown, assets?: { name?: unknown, created_at?: unknown }[] }} GithubRelease
 * @typedef {{ since: string | null, releases: number }} Lead how many betas are newer than production, and since when
 * @typedef {{ beta: string | null, production: string | null, lead: Lead | null }} PartVersions
 */

/** @param {unknown} tag @returns {string | null} */
const versionTag = tag => (typeof tag === "string" && VERSION.test(tag) ? tag : null);

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)/;

/**
 * Whether `tag` is a strictly newer version than `than`, compared numerically so v1.10.0 is newer than v1.9.0. A tag
 * that isn't a version is never newer.
 * @param {string} tag
 * @param {string} than
 */
export function isNewer(tag, than) {
  const a = SEMVER.exec(tag)?.slice(1).map(Number);
  const b = SEMVER.exec(than)?.slice(1).map(Number);
  if (!a || !b) return false;
  for (let n = 0; n < 3; n++) if (a[n] !== b[n]) return a[n] > b[n];
  return false;
}

/** @param {GithubRelease} release @param {string} ending */
const assetOf = (release, ending) =>
  Array.isArray(release.assets)
    ? release.assets.find(asset => typeof asset?.name === "string" && asset.name.endsWith(ending))
    : undefined;

/**
 * A part's beta is its newest release that isn't a draft, is a pre-release and is newer than production, so the older
 * pre-releases a Promote leaves behind never come back as betas. A part that names a beta asset also needs it attached,
 * so only builds that can reach testers count. With no production, any such pre-release counts. Its production is the
 * latest release. The beta's lead runs from when the first such pre-release could reach testers, so a new beta doesn't
 * restart it.
 * @param {GithubRelease[]} releases newest first
 * @param {GithubRelease | null} latest
 * @param {string | null} betaAsset the ending an asset must have, such as `.apk`
 * @returns {PartVersions}
 */
export function partVersionsOf(releases, latest, betaAsset) {
  const production = versionTag(latest?.tag_name);
  const betas = releases.filter(release => {
    const tag = versionTag(release.tag_name);
    return (
      tag !== null &&
      release.draft !== true &&
      release.prerelease === true &&
      (betaAsset === null || assetOf(release, betaAsset) !== undefined) &&
      (production === null || isNewer(tag, production))
    );
  });
  if (!betas.length) return { beta: null, production, lead: null };
  const starts = betas
    .map(release => Date.parse(String(betaAsset ? assetOf(release, betaAsset)?.created_at : release.published_at)))
    .filter(Number.isFinite);
  return {
    beta: versionTag(betas[0].tag_name),
    production,
    lead: { since: starts.length ? new Date(Math.min(...starts)).toISOString() : null, releases: betas.length },
  };
}

/** Where a release's app is signed. GitHub records that as a deployment, but it puts nothing live. */
const SIGNING = "release";

/**
 * Whether any deploy of a tag has succeeded. GitHub keeps a deploy's earlier statuses, so one replaced since counts.
 * @param {string} repo
 * @param {string} tag
 * @param {string} token
 */
async function isDeployed(repo, tag, token) {
  const deployments = /** @type {{ id: number, environment?: unknown }[]} */ (
    await githubCall("GET", `/repos/${repo}/deployments?ref=${encodeURIComponent(tag)}&per_page=10`, token)
  );
  const statuses = /** @type {{ state?: unknown }[][]} */ (
    await Promise.all(
      deployments
        .filter(({ environment }) => environment !== SIGNING)
        .map(({ id }) => githubCall("GET", `/repos/${repo}/deployments/${id}/statuses?per_page=100`, token)),
    )
  );
  return statuses.flat().some(({ state }) => state === "success");
}

/**
 * Reads a part's versions from its repository's GitHub Releases. A release can be published while its deploy still waits
 * for approval, so a version we haven't recorded counts only once it's deployed. Two are proof by themselves: Promote
 * marks a release as the latest after deploying it, and a beta's asset is attached once it can reach testers. A failed
 * read gives null, so the stored rows stay.
 * @param {VersionsEnv} env
 * @param {{ product: string, part: string, source: import("./parts.js").VersionSource, stored: { beta?: string, production?: string } }} target
 * @returns {Promise<PartVersions | null>}
 */
async function readPartVersions(env, { product, part, source, stored }) {
  const { repo, betaAsset, promote } = source;
  try {
    const token = await installationToken(env, repo.split("/")[0]);
    const listed = await githubCall("GET", `/repos/${repo}/releases?per_page=100`, token);
    const releases = /** @type {GithubRelease[]} */ (Array.isArray(listed) ? listed : []);
    const latest = /** @type {GithubRelease | null} */ (
      await githubCall("GET", `/repos/${repo}/releases/latest`, token).catch(error => {
        if (error instanceof Error && error.message === "github-404") return null;
        throw error;
      })
    );
    const isLive = async (/** @type {string | null} */ tag, /** @type {string | undefined} */ recorded) =>
      tag === null || tag === recorded || (await isDeployed(repo, tag, token));
    let versions = partVersionsOf(releases, latest, betaAsset);
    if (!betaAsset && !(await isLive(versions.beta, stored.beta))) {
      const { beta } = stored;
      const deployed = beta ? releases.filter(({ tag_name: tag }) => !isNewer(String(tag), beta)) : [];
      versions = partVersionsOf(deployed, latest, betaAsset);
    }
    if (!promote && !(await isLive(versions.production, stored.production))) versions.production = null;
    return versions;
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
  const [products, recorded] = await Promise.all([
    env.DB.prepare("SELECT slug, environments, parts FROM products ORDER BY slug").all(),
    env.DB.prepare("SELECT product, part, environment, version FROM deployed_versions").all(),
  ]);
  const storedFor = (/** @type {string} */ product, /** @type {string} */ part) =>
    Object.fromEntries(
      recorded.results
        .filter(row => row.product === product && row.part === part)
        .map(row => [String(row.environment), String(row.version)]),
    );
  const targets = products.results.flatMap(row =>
    environmentsOf(row.environments).map(environment => ({ product: String(row.slug), ...environment })),
  );
  const partTargets = products.results.flatMap(row =>
    partsOf(row.parts).flatMap(({ id, versions }) =>
      versions
        ? [{ product: String(row.slug), part: id, source: versions, stored: storedFor(String(row.slug), id) }]
        : [],
    ),
  );
  const [seen, partsSeen] = await Promise.all([
    Promise.all(targets.map(async target => ({ ...target, version: await probe(target.healthUrl) }))),
    Promise.all(
      partTargets.map(async target => ({
        ...target,
        versions: await readPartVersions(env, target),
      })),
    ),
  ]);

  const at = now.toISOString();
  const upsert = env.DB.prepare(
    `INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen, ahead_since, releases_ahead)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (product, part, environment) DO UPDATE SET
       first_seen = CASE WHEN deployed_versions.version = excluded.version THEN deployed_versions.first_seen
                         ELSE excluded.first_seen END,
       version = excluded.version, last_seen = excluded.last_seen,
       ahead_since = excluded.ahead_since, releases_ahead = excluded.releases_ahead`,
  );
  const statements = [];
  for (const { product, name, version } of seen) {
    if (version === null) {
      log(env, "warn", "versions.probe-failed", { product });
      continue;
    }
    statements.push(upsert.bind(product, "", name, version, at, at, null, null));
  }
  for (const { product, part, versions } of partsSeen) {
    if (!versions) continue;
    for (const [environment, version, lead] of /** @type {const} */ ([
      ["beta", versions.beta, versions.lead],
      ["production", versions.production, null],
    ])) {
      if (version !== null)
        statements.push(
          upsert.bind(product, part, environment, version, at, at, lead?.since ?? null, lead?.releases ?? null),
        );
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
