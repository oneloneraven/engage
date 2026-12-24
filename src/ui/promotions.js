/**
 * @typedef {import("./api.js").PartSignal} PartSignal
 * @typedef {[where: string, what: string][]} Changes
 */

const DEAFTLY_APP = "deaftly/app";

/** @param {string} tag */
const becomesLatest = tag => `${tag} changes from a pre-release to the latest release.`;

/**
 * What releasing a part to production changes, place by place, as its Promote workflow does it.
 * @param {string} slug
 * @param {PartSignal} part
 * @param {string} tag
 * @returns {Changes}
 */
export function productionChanges(slug, part, tag) {
  if (`${slug}/${part.id}` === DEAFTLY_APP)
    return [
      ["GitHub", becomesLatest(tag)],
      ["Website", `deaftly.com rebuilds to offer ${tag} as the download.`],
      ["Google Play", "Production track, only if PLAY_PRODUCTION_ENABLED is on in Deaftly's GitHub settings."],
    ];
  const from = part.beta?.production;
  return [
    [part.name, from ? `Production moves from ${from} to ${tag}.` : `Production moves to ${tag}.`],
    ["GitHub", becomesLatest(tag)],
  ];
}

/**
 * What releasing a part to its Alpha changes, place by place.
 * @param {PartSignal} part
 * @param {string} tag
 * @returns {Changes}
 */
export const alphaChanges = (part, tag) => [
  ["Google Play", "Closed test (Alpha) track. Testers get it once Google has reviewed it."],
  ["GitHub", `No change. ${tag} stays ${part.beta ? "a pre-release" : "the latest release"}.`],
  ["Website", "No change."],
];
