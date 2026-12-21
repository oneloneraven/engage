import { githubCall, installationToken } from "../../github/app.js";

const PER_PAGE = 100;
const MAX_PAGES = 10;
const REPO = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;

/** @typedef {import("../../github/app.js").GithubEnv} DownloadsEnv */

/** @param {DownloadsEnv} env */
export const ready = env => Boolean(env.GITHUB_APP_CLIENT_ID && env.GITHUB_APP_PRIVATE_KEY);

/** Download counts are running totals with no history. */
export const canLookBack = false;

/**
 * Each release, newest first, with the downloads of its assets that match the config's pattern; releases with no
 * matching asset are left out.
 * @param {DownloadsEnv} env
 * @param {{ repo?: unknown, assetPattern?: unknown }} config
 * @returns {Promise<{ key: string, value: number }[]>}
 */
async function byRelease(env, config) {
  const match = typeof config.repo === "string" ? REPO.exec(config.repo) : null;
  if (!match || typeof config.assetPattern !== "string") throw new Error("bad-config");
  const pattern = new RegExp(config.assetPattern);
  const token = await installationToken(env, match[1]);
  const counts = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const releases = /** @type {{ tag_name: string, assets?: { name: string, download_count: number }[] }[]} */ (
      await githubCall("GET", `/repos/${match[1]}/${match[2]}/releases?per_page=${PER_PAGE}&page=${page}`, token)
    );
    for (const release of releases) {
      const assets = (release.assets ?? []).filter(asset => pattern.test(asset.name));
      if (assets.length)
        counts.push({ key: release.tag_name, value: assets.reduce((sum, asset) => sum + asset.download_count, 0) });
    }
    if (releases.length < PER_PAGE) return counts;
  }
  throw new Error("too-many-releases");
}

/**
 * The running total of downloads of matching release assets. The read side turns totals into downloads per day.
 * @param {DownloadsEnv} env
 * @param {{ repo?: unknown, assetPattern?: unknown }} config
 * @returns {Promise<number>}
 */
export async function read(env, config) {
  return (await byRelease(env, config)).reduce((sum, release) => sum + release.value, 0);
}

/**
 * Downloads by release over all time: GitHub keeps only running totals, so no window applies.
 * @param {DownloadsEnv} env
 * @param {{ repo?: unknown, assetPattern?: unknown }} config
 */
export async function breakdown(env, config) {
  return [{ label: "Release", rows: await byRelease(env, config) }];
}
