const SENTENCES = {
  "no-contact": "Couldn't send: this person didn't leave an email address.",
  "reply-secret-missing": "Couldn't send: reply addresses aren't set up on this server yet.",
  "send-failed": "Couldn't send the reply, and nothing was sent: try again in a minute.",
  "tester-email-failed": "Couldn't send the test emails: try again in a minute.",
  "github-app-not-configured": "Couldn't create the issue: GitHub isn't connected on this server yet.",
  "issue-exists": "This item already has a GitHub issue.",
  "repo-not-registered": "Couldn't create the issue: that repository isn't registered for this product.",
  "no-consent": "Couldn't save the quote: this person didn't agree to be quoted.",
  "not-faithful": "That text isn't in the message exactly as written: select it again.",
  "not-found": "That item no longer exists.",
  "release-not-failed": "This release doesn't need dismissing any more: reload the page.",
  "release-not-pending": "This release has already been decided: reload the page.",
  "release-expired": "GitHub no longer waits on this run: start it again.",
  "release-not-approved-in-coraxia": "Coraxia hasn't approved this release yet.",
  "release-approval-mismatch": "Coraxia's approval is for a different commit: approve this release there again",
  "release-attempt-unknown":
    "This release was recorded before approvals moved to Coraxia: re-run the job to approve it.",
  "coraxia-unavailable": "Couldn't confirm the approval with Coraxia just now",
  "nothing-to-promote": "There's nothing to promote: the pre-release is already what everyone has. Reload the page.",
  "not-been-to-alpha": "Testers haven't had this version yet. Close this and start again to release it anyway.",
  "no-release-source": "Engage can't tell which pre-release this part has, so it can't release it.",
  "not-promotable": "This part has no Promote workflow, so Engage can't promote it.",
  "repo-not-gated": "Engage doesn't gate this repository's releases, so it can't start a release for it.",
  "promote-app-not-configured": "Couldn't start the Promote: the Promote App isn't connected on this server yet.",
  "promote-unavailable":
    "Couldn't start the Promote: GitHub couldn't find the Promote workflow or the tag, or the Promote App isn't installed on this repository.",
  "promote-failed": "Couldn't start the Promote: try again in a minute.",
  "source-unavailable": "Couldn't read these figures from their source: try again in a minute.",
  "product-unavailable": "Couldn't reach the product to read these figures: try again in a minute.",
  "bad-request": "That didn't look right: check what you entered and try again.",
  "bad-cursor": "That list is out of date: reload the page.",
  "browser-not-supported": "Couldn't turn on notifications: Engage can only send them to Firefox.",
  "push-not-configured": "Couldn't send: notifications aren't set up on this server yet.",
  "device-gone": "That browser has stopped accepting notifications, so it's been removed. Turn them on there again.",
  "phone-not-connected": "That phone isn't connected. Open Engage on it, then try again.",
  "device-unreachable": "Couldn't send the test: try again in a minute.",
  forbidden: "You're not signed in to Engage any more: reload the page to sign in again.",
  "signed-out": "You've been signed out: sign in again, then try that again.",
  network: "Couldn't reach Engage: check your connection and try again.",
};

const GITHUB_REFUSED = "GitHub refused the request (it may be down): try again in a minute.";
const FALLBACK = "Something went wrong on our side: try again in a minute.";

/**
 * Turns an API error code into a sentence in the interface's voice.
 * @param {string} code
 */
export function sentenceFor(code) {
  if (Object.hasOwn(SENTENCES, code)) return SENTENCES[/** @type {keyof typeof SENTENCES} */ (code)];
  if (/^github-\d+$/.test(code)) return GITHUB_REFUSED;
  return FALLBACK;
}
