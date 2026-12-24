import { WORDMARK, wordmarkAttachment } from "./wordmark.js";

const SYSTEM_FONTS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const HEADING_FONT = `font-family:'Bricolage Grotesque',${SYSTEM_FONTS}`;
const BODY_FONT = `font-family:'Atkinson Hyperlegible Next',${SYSTEM_FONTS}`;
const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** @typedef {{ subject: string, html: string, text: string, attachments: ReturnType<typeof wordmarkAttachment>[] }} Email */

/** @param {string} value */
const escapeHtml = value => value.replace(/[&<>"']/g, char => ENTITIES[/** @type {keyof typeof ENTITIES} */ (char)]);

/**
 * The design every tester email shares. `heading` and `body` are markup, so anything variable in them is escaped first.
 * @param {{ title: string, preview: string, heading: string, body: string, leaveUrl: string }} email
 */
const page = ({ title, preview, heading, body, leaveUrl }) => `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${title}</title>
<style>
@media (max-width: 480px) { .pad { padding-left: 24px !important; padding-right: 24px !important; } .head { font-size: 40px !important; } .outer { padding: 0 !important; } .shell { border-radius: 0 !important; } }
@media (prefers-color-scheme: dark) { .page { background: #121212 !important; } .card { background: #1a1a1a !important; } .ink { color: #e4e4e4 !important; } .tint { background: #4e2f75 !important; } .brand { color: #efe7f7 !important; } .dot { background: #c7a8ea !important; } }
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#efe7f7;">
<div style="display:none;max-height:0;overflow:hidden;">${preview}</div>
<table role="presentation" class="page" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#efe7f7" style="background:#efe7f7;"><tr><td class="outer" align="center" style="padding:32px 16px;">
<table role="presentation" class="shell" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;border-radius:28px;overflow:hidden;">
<tr><td class="pad" bgcolor="#6a4596" style="background:#6a4596;padding:36px 40px 44px;">
<p style="margin:0 0 56px;"><img src="cid:${WORDMARK.contentId}" width="${WORDMARK.width}" height="${WORDMARK.height}" alt="Deaftly" style="display:block;border:0;${HEADING_FONT}font-size:28px;font-weight:800;color:#ffffff;"></p>
<h1 class="head" style="margin:0;${HEADING_FONT}font-size:52px;line-height:1.02;font-weight:800;letter-spacing:-1.8px;color:#ffffff;">${heading}<span aria-hidden="true" style="border-right:5px solid #ffe15c;margin-left:6px;font-size:0.85em;">&#8203;</span></h1>
</td></tr>
<tr><td class="card pad" bgcolor="#ffffff" style="background:#ffffff;padding:40px;">
${body}
</td></tr>
<tr><td class="pad" bgcolor="#4e2f75" style="background:#4e2f75;padding:32px 40px 36px;">
<p style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#ffffff;">Don't want to be a tester any more? <a href="${escapeHtml(leaveUrl)}" style="color:#ffe15c;font-weight:700;">Leave here</a></p>
<p style="margin:0;${BODY_FONT}font-size:18px;line-height:1.6;color:#efe7f7;">Deaftly is made by <a href="https://oneloneraven.com/" style="color:#ffffff;font-weight:700;">One Lone Raven</a>. Democratising ethical, privacy-first tech. Our apps are free for individuals and supported by <a href="https://www.patreon.com/oneloneraven" style="color:#ffffff;font-weight:700;">our patrons</a>. No ads, no paywalls, no selling your data.</p>
</td></tr></table></td></tr></table>
</body>
</html>
`;

/** @param {string} leaveUrl */
const textFooter = leaveUrl => `Don't want to be a tester any more? Leave here (${leaveUrl})

Deaftly is made by One Lone Raven (https://oneloneraven.com/). Democratising ethical, privacy-first tech. Our apps are free for individuals and supported by our patrons (https://www.patreon.com/oneloneraven). No ads, no paywalls, no selling your data.`;

/**
 * @param {{ confirmUrl: string, leaveUrl: string }} links
 * @returns {Email}
 */
export function confirmEmail({ confirmUrl, leaveUrl }) {
  const subject = "Confirm you want to test Deaftly";
  return {
    subject,
    html: page({
      title: subject,
      preview: "One tap and you're on your way to being an Alpha tester.",
      heading: "Confirm<br>it's you",
      body: `<p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Thank you so much for offering to test Deaftly. It means a lot to us.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px;"><tr><td bgcolor="#ffe15c" style="border-radius:16px;background:#ffe15c;"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:18px 34px;${HEADING_FONT}font-size:20px;line-height:1.2;font-weight:800;color:#15151a;text-decoration:none;border-radius:16px;">Confirm it's you</a></td></tr></table><p class="ink" style="margin:0;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">If you didn't sign up, ignore this email and we'll delete your details after 7 days.</p>`,
      leaveUrl,
    }),
    text: `Thank you so much for offering to test Deaftly. It means a lot to us.

Confirm it's you (${confirmUrl})

If you didn't sign up, ignore this email and we'll delete your details after 7 days.

${textFooter(leaveUrl)}`,
    attachments: [wordmarkAttachment()],
  };
}

/**
 * @param {{ joinUrl: string, leaveUrl: string }} links
 * @returns {Email}
 */
export function invitationEmail({ joinUrl, leaveUrl }) {
  const subject = "You're in: join the Deaftly Alpha";
  return {
    subject,
    html: page({
      title: subject,
      preview: "Join on Google Play and install Deaftly.",
      heading: "You're in!",
      body: `<p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Welcome to the Deaftly Alpha! There's one last step. Using the Google account you signed up with, join the test and install Deaftly.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px;"><tr><td bgcolor="#ffe15c" style="border-radius:16px;background:#ffe15c;"><a href="${escapeHtml(joinUrl)}" style="display:inline-block;padding:18px 34px;${HEADING_FONT}font-size:20px;line-height:1.2;font-weight:800;color:#15151a;text-decoration:none;border-radius:16px;">Join on Google Play</a></td></tr></table><p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Then use it for real: at the shops, at the doctor's, with your mates. Please stay signed up for at least 14 days in a row, because Google needs that before we can release Deaftly to everyone.</p><p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Tell us everything, good or bad. Open Help in the app, then tap <strong>Report an issue</strong> or <strong>Tell us what you think</strong>. We want to hear what annoys you just as much as what you love.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:12px 0 0;"><tr><td class="tint" bgcolor="#efe7f7" style="border-radius:20px;background:#efe7f7;padding:28px;"><h2 class="brand" style="margin:0 0 12px;${HEADING_FONT}font-size:26px;line-height:1.02;font-weight:800;letter-spacing:-0.8px;color:#4e2f75;">We appreciate you very much &lt;3</h2><p class="ink" style="margin:0;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">This helps us to make Deaftly better for everybody, and it means it's shaped by deaf people for deaf people.</p></td></tr></table>`,
      leaveUrl,
    }),
    text: `Welcome to the Deaftly Alpha! There's one last step. Using the Google account you signed up with, join the test and install Deaftly.

Join on Google Play (${joinUrl})

Then use it for real: at the shops, at the doctor's, with your mates. Please stay signed up for at least 14 days in a row, because Google needs that before we can release Deaftly to everyone.

Tell us everything, good or bad. Open Help in the app, then tap Report an issue or Tell us what you think. We want to hear what annoys you just as much as what you love.

This helps us to make Deaftly better for everybody, and it means it's shaped by deaf people for deaf people.

We appreciate you very much <3

${textFooter(leaveUrl)}`,
    attachments: [wordmarkAttachment()],
  };
}

/** @param {string} change */
const changeRow = change =>
  `<tr role="listitem"><td valign="top" width="28" style="padding:9px 14px 16px 0;"><div class="dot" style="width:12px;height:12px;border-radius:12px;background:#6a4596;font-size:0;line-height:0;">&nbsp;</div></td><td class="ink" style="padding:0 0 16px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">${escapeHtml(change)}</td></tr>`;

/**
 * @param {{ version: string, changes: string[], updateUrl: string, leaveUrl: string }} release
 * @returns {Email}
 */
export function newVersionEmail({ version, changes, updateUrl, leaveUrl }) {
  const subject = `Deaftly ${version.replace(/^v/, "")} is ready to test`;
  return {
    subject,
    html: page({
      title: escapeHtml(subject),
      preview: "Here's what's changed.",
      heading: escapeHtml(subject),
      body: `<p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">There's a new version of Deaftly to try. Here's what's changed:</p><table role="list" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 12px;">${changes.map(changeRow).join("")}</table><p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">If Deaftly hasn't updated itself, update it here:</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px;"><tr><td bgcolor="#ffe15c" style="border-radius:16px;background:#ffe15c;"><a href="${escapeHtml(updateUrl)}" style="display:inline-block;padding:18px 34px;${HEADING_FONT}font-size:20px;line-height:1.2;font-weight:800;color:#15151a;text-decoration:none;border-radius:16px;">Update Deaftly</a></td></tr></table><p class="ink" style="margin:0 0 20px;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Found a problem, or got an idea? Open Help in the app, then tap <strong>Report an issue</strong> or <strong>Tell us what you think</strong>.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:12px 0 0;"><tr><td class="tint" bgcolor="#efe7f7" style="border-radius:20px;background:#efe7f7;padding:28px;"><h2 class="brand" style="margin:0 0 12px;${HEADING_FONT}font-size:26px;line-height:1.02;font-weight:800;letter-spacing:-0.8px;color:#4e2f75;">Thank you for sticking with us.</h2><p class="ink" style="margin:0;${BODY_FONT}font-size:18px;line-height:1.6;color:#15151a;">Every problem you find and every idea you send makes Deaftly better for the next person who needs it, and we don't take that for granted. We couldn't do this without you.</p></td></tr></table>`,
      leaveUrl,
    }),
    text: `There's a new version of Deaftly to try. Here's what's changed:

${changes.map(change => `- ${change}`).join("\n")}

If Deaftly hasn't updated itself, update it here (${updateUrl})

Found a problem, or got an idea? Open Help in the app, then tap Report an issue or Tell us what you think.

Thank you for sticking with us. Every problem you find and every idea you send makes Deaftly better for the next person who needs it, and we don't take that for granted. We couldn't do this without you.

${textFooter(leaveUrl)}`,
    attachments: [wordmarkAttachment()],
  };
}
