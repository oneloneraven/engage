import * as v from "valibot";
import { notifyTester, notifyTesterLeft } from "../notifications/notify.js";
import { json } from "../lib/http.js";
import { clientIp, isLimited } from "../lib/rate-limit.js";
import { verifyTurnstile } from "../lib/turnstile.js";
import { getProduct } from "../registry.js";
import { sendConfirmEmail, tokenSecret } from "./send.js";
import { addSignUp, confirmSignUp, removeTester } from "./store.js";
import { readTesterToken } from "./tokens.js";

const BODY_LIMIT_BYTES = 16 * 1024;
const FORM = "application/x-www-form-urlencoded";

const email = v.pipe(v.string(), v.trim(), v.maxLength(254), v.email());
const signUpSchema = v.object({
  product: v.pipe(v.string(), v.maxLength(64)),
  googleEmail: email,
  contactEmail: v.optional(email),
  hpx: v.optional(v.string()),
  "cf-turnstile-response": v.optional(v.pipe(v.string(), v.maxLength(2048))),
});
const linkSchema = v.object({
  product: v.pipe(v.string(), v.maxLength(64)),
  token: v.optional(v.pipe(v.string(), v.maxLength(200)), ""),
});

/** @typedef {import("../worker.js").Env} Env */
/** @typedef {import("../worker.js").Context} Context */

/** @param {string} testersUrl @param {string} page */
const goTo = (testersUrl, page) =>
  new Response(null, {
    status: 303,
    headers: { Location: new URL(`${page}/`, testersUrl).href, "Cache-Control": "no-store" },
  });

/**
 * A posted form's fields, blank ones left out, or the response that refuses it.
 * @param {Request} request
 * @param {Env} env
 * @returns {Promise<Record<string, string> | Response>}
 */
async function readForm(request, env) {
  if (!(request.headers.get("Content-Type") ?? "").startsWith(FORM)) {
    return json({ error: "unsupported-media-type" }, 415);
  }
  if (await isLimited(env.INTAKE_WEB_LIMITER, `testers:${clientIp(request)}`)) {
    return json({ error: "rate-limited" }, 429);
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > BODY_LIMIT_BYTES) return json({ error: "too-large" }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > BODY_LIMIT_BYTES) return json({ error: "too-large" }, 413);
  const fields = new URLSearchParams(new TextDecoder().decode(bytes));
  return Object.fromEntries([...fields].filter(([, value]) => value !== ""));
}

/**
 * Takes a sign-up from a product's site. The answer and the email are the same whether or not the address is already a tester's.
 * @param {Request} request
 * @param {Env} env
 * @param {Context} ctx
 * @returns {Promise<Response>}
 */
export async function handleSignUp(request, env, ctx) {
  const fields = await readForm(request, env);
  if (fields instanceof Response) return fields;
  const parsed = v.safeParse(signUpSchema, fields);
  if (!parsed.success) {
    const paths = parsed.issues.map(issue => v.getDotPath(issue) ?? "body");
    return json({ error: "invalid-submission", fields: [...new Set(paths)] }, 400);
  }
  const { googleEmail, contactEmail = null, hpx, "cf-turnstile-response": turnstile } = parsed.output;
  const product = await getProduct(env, parsed.output.product);
  const testersUrl = product?.testersUrl;
  if (!product || !testersUrl) return json({ error: "invalid-submission", fields: ["product"] }, 400);
  if (hpx) return goTo(testersUrl, "thanks");
  if (!(await verifyTurnstile(turnstile, clientIp(request), env, product.domains))) {
    return json({ error: "verification-failed" }, 400);
  }

  tokenSecret(env);
  const id = await addSignUp(env, { product: product.slug, googleEmail, contactEmail });
  if (id) {
    // A sign-up whose email failed is dropped, so trying again starts afresh.
    ctx.waitUntil(
      sendConfirmEmail(env, product, id, contactEmail ?? googleEmail).catch(() =>
        env.DB.prepare("DELETE FROM testers WHERE id = ?").bind(id).run(),
      ),
    );
  }
  return goTo(testersUrl, "thanks");
}

/**
 * Acts on the token from an emailed link, then shows the page for what happened. A link that doesn't work goes to `expired`.
 * @param {Request} request
 * @param {Env} env
 * @param {import("./tokens.js").TokenPurpose} purpose
 * @param {(product: import("../registry.js").Product, testerId: string) => Promise<string | null>} act the page to show, or null when the link has expired
 * @returns {Promise<Response>}
 */
async function handleLink(request, env, purpose, act) {
  const fields = await readForm(request, env);
  if (fields instanceof Response) return fields;
  const parsed = v.safeParse(linkSchema, fields);
  const product = parsed.success ? await getProduct(env, parsed.output.product) : null;
  if (!parsed.success || !product?.testersUrl) return json({ error: "invalid-submission" }, 400);
  const testerId = await readTesterToken(tokenSecret(env), purpose, parsed.output.token);
  return goTo(product.testersUrl, (testerId && (await act(product, testerId))) || "expired");
}

/**
 * @param {Request} request
 * @param {Env} env
 * @param {Context} ctx
 */
export const handleConfirm = (request, env, ctx) =>
  handleLink(request, env, "confirm", async (product, testerId) => {
    const confirmed = await confirmSignUp(env, product.slug, testerId);
    if (confirmed === "new") ctx.waitUntil(notifyTester(env, product));
    return confirmed && "confirmed";
  });

/**
 * @param {Request} request
 * @param {Env} env
 * @param {Context} ctx
 */
export const handleLeave = (request, env, ctx) =>
  handleLink(request, env, "leave", async (product, testerId) => {
    const { left, toTakeOff } = await removeTester(env, product.slug, testerId);
    if (toTakeOff) ctx.waitUntil(notifyTesterLeft(env, product));
    return left ? "left" : null;
  });
