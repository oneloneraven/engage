import * as v from "valibot";
import { githubCall, githubDownload, promoteToken } from "../github/app.js";
import { readZipText } from "../lib/zip.js";

const ARTEFACT = "alpha-release";
const FILE = "alpha.json";
const LIMIT_BYTES = 64 * 1024;

const schema = v.object({
  tag: v.string(),
  changes: v.pipe(v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(1000))), v.maxLength(100)),
});

/** @typedef {import("../github/app.js").PromoteEnv & { DB: import("../lib/db.js").Database }} AlphaChangesEnv */

/**
 * What testers will notice in a version, from the approved run that sent it to the closed test. A run that failed kept
 * no list, so the newest one that did is used.
 * @param {AlphaChangesEnv} env
 * @param {string} repo
 * @param {string} version
 * @returns {Promise<string[]>} empty when there's nothing they would notice
 */
export async function alphaChanges(env, repo, version) {
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT run_id FROM releases WHERE lower(repo) = lower(?) AND alpha_tag = ? AND state = 'approved' ORDER BY run_id DESC",
  )
    .bind(repo, version)
    .all();
  for (const { run_id: runId } of results) {
    const token = await promoteToken(env, repo);
    const { artifacts } = /** @type {{ artifacts?: { id: number, expired: boolean }[] }} */ (
      await githubCall("GET", `/repos/${repo}/actions/runs/${runId}/artifacts?name=${ARTEFACT}`, token)
    );
    const kept = artifacts?.find(artefact => !artefact.expired);
    if (!kept) continue;
    const archive = await githubDownload(`/repos/${repo}/actions/artifacts/${kept.id}/zip`, token);
    return parse(await readZipText(archive, FILE, LIMIT_BYTES), version);
  }
  throw new Error("alpha-changes-missing");
}

/** @param {string} text @param {string} version */
function parse(text, version) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("alpha-changes-invalid");
  }
  const parsed = v.safeParse(schema, value);
  if (!parsed.success || parsed.output.tag !== version) throw new Error("alpha-changes-invalid");
  return parsed.output.changes;
}
