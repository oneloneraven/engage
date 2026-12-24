const PART = /^[a-z0-9-]{1,40}$/;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i;
const DATASET = /^[a-z0-9_]{1,64}$/;

/**
 * @typedef {{ source: "github-releases", repo: string, betaAsset: string | null, promote: boolean, alpha: boolean, play: string | null }} VersionSource `play` is the app's package name on Google Play
 * @typedef {{ id: string, name: string, monitors: string[], metrics: string[], repos: string[], versions: VersionSource | null, requests: string | null, internal: boolean }} Part
 */

/**
 * Where a part's beta and production versions come from. The repository must be one of the part's own, or it's ignored.
 * @param {{ repos?: unknown, versions?: any }} part
 * @returns {VersionSource | null}
 */
function versionsOf(part) {
  const { source, repo, betaAsset, promote, alpha, play } = part.versions ?? {};
  if (source !== "github-releases" || typeof repo !== "string" || !REPO.test(repo)) return null;
  const own = Array.isArray(part.repos) && part.repos.includes(repo);
  if (!own) return null;
  const asset = typeof betaAsset === "string" && betaAsset.startsWith(".") ? betaAsset : null;
  const app = typeof play === "string" && PACKAGE.test(play) ? play : null;
  return { source, repo, betaAsset: asset, promote: promote === true, alpha: alpha === true, play: app };
}

/**
 * A product's parts (app, website and so on), each naming the monitors, usage figures, repositories and request dataset
 * that are its own.
 * @param {unknown} raw
 * @returns {Part[]}
 */
export function partsOf(raw) {
  const strings = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.filter(v => typeof v === "string") : []);
  return arrayIn(raw)
    .filter(part => typeof part?.id === "string" && PART.test(part.id) && typeof part.name === "string")
    .map(part => ({
      id: part.id,
      name: part.name,
      monitors: strings(part.monitors),
      metrics: strings(part.metrics),
      repos: strings(part.repos),
      versions: versionsOf(part),
      requests: typeof part.requests === "string" && DATASET.test(part.requests) ? part.requests : null,
      internal: part.internal === true,
    }));
}

/**
 * @param {unknown} raw JSON text
 * @param {(parsed: any) => unknown} pick
 * @returns {any[]} the picked array, or empty when the text or the pick isn't one
 */
export function arrayIn(raw, pick = parsed => parsed) {
  try {
    const value = pick(JSON.parse(String(raw)));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
