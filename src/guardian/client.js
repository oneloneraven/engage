const TIMEOUT_MS = 10_000;
const STATUSES = new Set(["pass", "fail", "unknown", "skipped"]);
const PATH_START = "/?";
const MAX_PATH = 2000;

/**
 * @typedef {{ GUARDIAN_RESULTS_URL?: string, GUARDIAN_CLIENT_ID?: string, GUARDIAN_CLIENT_SECRET?: string }} GuardianEnv
 * @typedef {{ kind: string, path: string }} GuardianFix
 * @typedef {{ target: string, check: string, title: string, status: "pass" | "fail" | "unknown" | "skipped", reason: string, link: string | null, checkedAt: string, fix: GuardianFix | null, exceptionPath: string | null }} GuardianResult
 */

/** Guardian couldn't answer. The message is a reason class and never holds a secret. */
export class GuardianUnavailable extends Error {
  /** @param {string} reason `not-configured`, `unreachable`, `guardian-shape` or `guardian-<status>` */
  constructor(reason) {
    super(reason);
    this.name = "GuardianUnavailable";
  }
}

/** @param {GuardianEnv} env */
const settings = env => ({
  url: env.GUARDIAN_RESULTS_URL?.trim(),
  id: env.GUARDIAN_CLIENT_ID?.trim(),
  secret: env.GUARDIAN_CLIENT_SECRET?.trim(),
});

/** Whether Engage has everything it needs to ask Guardian. @param {GuardianEnv} env */
export function guardianConfigured(env) {
  const { url, id, secret } = settings(env);
  return Boolean(url && id && secret);
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = value => typeof value === "object" && value !== null && !Array.isArray(value);

/** @param {unknown} value @returns {value is Omit<GuardianResult, "fix" | "exceptionPath"> & { fix?: unknown, exceptionPath?: unknown }} */
function isResult(value) {
  if (!isObject(value)) return false;
  const { target, check, title, status, reason, link, checkedAt } = value;
  return (
    typeof target === "string" &&
    typeof check === "string" &&
    typeof title === "string" &&
    typeof status === "string" &&
    STATUSES.has(status) &&
    typeof reason === "string" &&
    (link === null || typeof link === "string") &&
    typeof checkedAt === "string"
  );
}

/**
 * A path on Guardian's page, or null for anything that could lead elsewhere once Guardian's address is put before it.
 * @param {unknown} value
 */
const pagePath = value =>
  typeof value === "string" && value.startsWith(PATH_START) && value.length <= MAX_PATH ? value : null;

/** @param {unknown} value @returns {GuardianFix | null} */
function fixFrom(value) {
  if (!isObject(value) || typeof value.kind !== "string") return null;
  const path = pagePath(value.path);
  return path === null ? null : { kind: value.kind, path };
}

/**
 * Every result Guardian holds and the version of the standard it checks against, read with Engage's Access service
 * token. Guardian is the one place repositories are checked: Engage only shows what it says.
 * @param {GuardianEnv} env
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ standard: string | null, results: GuardianResult[] }>}
 */
export async function guardianResults(env, fetchImpl = fetch) {
  const { url, id, secret } = settings(env);
  if (!url || !id || !secret) throw new GuardianUnavailable("not-configured");
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GuardianUnavailable("unreachable");
  }
  if (!response.ok) throw new GuardianUnavailable(`guardian-${response.status}`);
  /** @type {unknown} */
  let body;
  try {
    body = await response.json();
  } catch {
    throw new GuardianUnavailable("guardian-shape");
  }
  if (!isObject(body) || !Array.isArray(body.results) || !body.results.every(isResult))
    throw new GuardianUnavailable("guardian-shape");
  const { standard } = body;
  if (standard !== null && !(isObject(standard) && typeof standard.version === "string"))
    throw new GuardianUnavailable("guardian-shape");
  return {
    standard: standard === null ? null : String(standard.version),
    results: body.results.map(result => ({
      ...result,
      fix: fixFrom(result.fix),
      exceptionPath: pagePath(result.exceptionPath),
    })),
  };
}
