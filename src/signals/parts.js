const PART = /^[a-z0-9-]{1,40}$/;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/**
 * @typedef {{ source: "github-releases", repo: string }} VersionSource
 * @typedef {{ id: string, name: string, monitors: string[], metrics: string[], repos: string[], versions: VersionSource | null }} Part
 */

/**
 * Where a part's beta and production versions come from. The repository must be one of the part's own, or it's ignored.
 * @param {{ repos?: unknown, versions?: any }} part
 * @returns {VersionSource | null}
 */
function versionsOf(part) {
  const { source, repo } = part.versions ?? {};
  if (source !== "github-releases" || typeof repo !== "string" || !REPO.test(repo)) return null;
  const own = Array.isArray(part.repos) && part.repos.includes(repo);
  return own ? { source, repo } : null;
}

/**
 * A product's parts (app, website and so on), each naming the monitors, usage figures and repositories that are its own.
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
