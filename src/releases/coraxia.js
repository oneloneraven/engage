const TIMEOUT_MS = 10_000;

/**
 * @typedef {{ CORAXIA_URL?: string, CORAXIA_CLIENT_ID?: string, CORAXIA_CLIENT_SECRET?: string }} CoraxiaEnv
 * @typedef {{ approved: boolean, sha: string | null, expiresAt: string | null }} CoraxiaApproval
 */

/** Coraxia couldn't confirm an approval. The message is a reason class and never holds a secret. */
export class CoraxiaUnavailable extends Error {
  /** @param {string} reason `not-configured`, `unreachable`, `coraxia-shape` or `coraxia-<status>` */
  constructor(reason) {
    super(reason);
    this.name = "CoraxiaUnavailable";
  }
}

/** @param {unknown} body @returns {body is CoraxiaApproval} */
const isApproval = body => {
  if (typeof body !== "object" || body === null) return false;
  const { approved, sha, expiresAt } = /** @type {Record<string, unknown>} */ (body);
  return (
    typeof approved === "boolean" &&
    (sha === null || typeof sha === "string") &&
    (expiresAt === null || typeof expiresAt === "string")
  );
};

/**
 * Asks Coraxia whether it holds an approval for exactly this release's run attempt, with Engage's Access service token.
 * @param {CoraxiaEnv} env
 * @param {{ repo: string, environment: string, runId: number, runAttempt: number | null }} release
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<CoraxiaApproval>}
 */
export async function coraxiaApproval(env, release, fetchImpl = fetch) {
  const base = env.CORAXIA_URL?.trim();
  const id = env.CORAXIA_CLIENT_ID?.trim();
  const secret = env.CORAXIA_CLIENT_SECRET?.trim();
  if (!base || !id || !secret || release.runAttempt === null) throw new CoraxiaUnavailable("not-configured");
  const query = new URLSearchParams({
    repo: release.repo,
    environment: release.environment,
    run_id: String(release.runId),
    run_attempt: String(release.runAttempt),
  });
  let response;
  try {
    response = await fetchImpl(`${base.replace(/\/+$/, "")}/v1/approvals?${query}`, {
      headers: { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new CoraxiaUnavailable("unreachable");
  }
  if (!response.ok) throw new CoraxiaUnavailable(`coraxia-${response.status}`);
  /** @type {unknown} */
  let body;
  try {
    body = await response.json();
  } catch {
    throw new CoraxiaUnavailable("coraxia-shape");
  }
  if (!isApproval(body)) throw new CoraxiaUnavailable("coraxia-shape");
  return { approved: body.approved, sha: body.sha, expiresAt: body.expiresAt };
}

/**
 * Coraxia's approval page for exactly this release's run attempt, or null when it can't be approved there: the release
 * isn't waiting, has no recorded attempt, or Coraxia's address isn't set.
 * @param {CoraxiaEnv} env
 * @param {{ id: string, state: string, repo: string, environment: string, runId: number, runAttempt: number | null }} release
 * @returns {string | null}
 */
export function approvalLink(env, release) {
  if (release.state !== "pending" || release.runAttempt === null || !env.CORAXIA_URL) return null;
  try {
    const url = new URL("/approve", env.CORAXIA_URL);
    url.search = new URLSearchParams({
      repo: release.repo,
      environment: release.environment,
      run_id: String(release.runId),
      run_attempt: String(release.runAttempt),
      release: release.id,
    }).toString();
    return url.href;
  } catch {
    return null;
  }
}
