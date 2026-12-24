const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** @typedef {{ subject: string, html: string, text: string }} Email */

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
@media (prefers-color-scheme: dark) { .page { background: #121214 !important; } .card { background: #1f1f24 !important; } .ink { color: #f4f3ef !important; } .tint { background: #33254a !important; } .brand { color: #e3d2f7 !important; } .dot { background: #c7a8ea !important; } }
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f7f6f2;">
<div style="display:none;max-height:0;overflow:hidden;">${preview}</div>
<table role="presentation" class="page" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#f7f6f2" style="background:#f7f6f2;"><tr><td class="outer" align="center" style="padding:32px 16px;">
<table role="presentation" class="shell" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;border-radius:28px;overflow:hidden;">
<tr><td class="pad" bgcolor="#6a4596" style="background:#6a4596;padding:36px 40px 44px;">
<p style="margin:0 0 56px;${FONT}font-size:28px;line-height:1;font-weight:800;letter-spacing:-1px;color:#ffffff;">deaftly<span style="color:#ffe15c;">.</span></p>
<h1 class="head" style="margin:0;${FONT}font-size:52px;line-height:1.02;font-weight:800;letter-spacing:-1.8px;color:#ffffff;">${heading}<span aria-hidden="true" style="border-right:5px solid #ffe15c;margin-left:6px;font-size:0.85em;">&#8203;</span></h1>
</td></tr>
<tr><td class="card pad" bgcolor="#ffffff" style="background:#ffffff;padding:40px;">
${body}
</td></tr>
<tr><td class="pad" bgcolor="#4e2f75" style="background:#4e2f75;padding:32px 40px 36px;">
<p style="margin:0 0 20px;${FONT}font-size:16px;line-height:1.6;color:#ffffff;">Don't want to be a tester any more? <a href="${escapeHtml(leaveUrl)}" style="color:#ffe15c;font-weight:700;">Leave here</a></p>
<p style="margin:0;${FONT}font-size:15px;line-height:1.6;color:#efe7f7;">Deaftly is made by <a href="https://oneloneraven.com/" style="color:#ffffff;font-weight:700;">One Lone Raven</a>. Democratising ethical, privacy-first tech. Our apps are free for individuals and supported by <a href="https://www.patreon.com/oneloneraven" style="color:#ffffff;font-weight:700;">our patrons</a>. No ads, no paywalls, no selling your data.</p>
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
      body: `<p class="ink" style="margin:0 0 20px;${FONT}font-size:18px;line-height:1.6;color:#15151a;">Thank you so much for offering to test Deaftly. It means a lot to us.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px;"><tr><td bgcolor="#ffe15c" style="border-radius:16px;background:#ffe15c;"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:18px 34px;${FONT}font-size:20px;line-height:1.2;font-weight:800;color:#15151a;text-decoration:none;border-radius:16px;">Confirm it's you</a></td></tr></table><p class="ink" style="margin:0;${FONT}font-size:18px;line-height:1.6;color:#15151a;">If you didn't sign up, ignore this email and we'll delete your details after 7 days.</p>`,
      leaveUrl,
    }),
    text: `Thank you so much for offering to test Deaftly. It means a lot to us.

Confirm it's you (${confirmUrl})

If you didn't sign up, ignore this email and we'll delete your details after 7 days.

${textFooter(leaveUrl)}`,
  };
}
