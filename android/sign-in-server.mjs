// Stands in for Access's managed OAuth in front of a local Engage, so a debug build of the app can sign in on an emulator.
// It signs in anybody, so it listens on this computer only. See docs/android.md.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PORT = 4180;
const HERE = `http://localhost:${PORT}`;
const SIGNED_IN = "com.oneloneraven.engage:/signed-in";
const ENGAGE = process.env.ENGAGE_URL ?? "http://localhost:4173";
const ACCESS_LASTS_MS = Number(process.env.ACCESS_LASTS_S ?? 60) * 1000;

/** @type {Map<string, string>} */
const codes = new Map();
/** @type {Map<string, number>} */
const access = new Map();
/** @type {Set<string>} */
const refresh = new Set();

const random = () => randomBytes(16).toString("hex");

/** @param {import("node:http").ServerResponse} response @param {number} status @param {unknown} body */
const json = (response, status, body) =>
  response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

/** @param {import("node:http").IncomingMessage} request */
async function bodyOf(request) {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
}

/** @param {URLSearchParams} form */
function isAllowed(form) {
  if (form.get("grant_type") === "refresh_token") return refresh.delete(form.get("refresh_token") ?? "");
  const code = form.get("code") ?? "";
  const challenge = codes.get(code);
  codes.delete(code);
  return (
    challenge ===
    createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url")
  );
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", HERE);
  const body = await bodyOf(request);
  switch (url.pathname) {
    case "/.well-known/resource":
      return json(response, 200, { authorization_servers: [HERE] });
    case "/.well-known/oauth-authorization-server":
      return json(response, 200, {
        registration_endpoint: `${HERE}/oauth/register`,
        authorization_endpoint: `${HERE}/oauth/start`,
        token_endpoint: `${HERE}/oauth/token`,
      });
    case "/oauth/register":
      return json(response, 201, { client_id: "local" });
    case "/oauth/start": {
      if (url.searchParams.get("redirect_uri") !== SIGNED_IN)
        return json(response, 400, { error: "invalid_redirect_uri" });
      const code = random();
      codes.set(code, url.searchParams.get("code_challenge") ?? "");
      const answer = new URLSearchParams({ code, state: url.searchParams.get("state") ?? "" });
      return response.writeHead(302, { Location: `${SIGNED_IN}?${answer}` }).end();
    }
    case "/oauth/token": {
      const form = new URLSearchParams(body.toString());
      if (!isAllowed(form)) return json(response, 400, { error: "invalid_grant" });
      const tokens = { access_token: random(), refresh_token: random() };
      access.set(tokens.access_token, Date.now() + ACCESS_LASTS_MS);
      refresh.add(tokens.refresh_token);
      console.log(form.get("grant_type"));
      return json(response, 200, tokens);
    }
  }
  const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
  if ((access.get(token) ?? 0) < Date.now()) {
    if (request.headers.accept?.startsWith("text/html"))
      return response.writeHead(302, { Location: `${HERE}/oauth/login` }).end();
    response.setHeader("WWW-Authenticate", `Bearer resource_metadata="${HERE}/.well-known/resource"`);
    return json(response, 401, { error: "unauthorised" });
  }
  const { host: _, authorization: __, connection: ___, "content-length": ____, ...headers } = request.headers;
  const answer = await fetch(ENGAGE + url.pathname + url.search, {
    method: request.method,
    headers: /** @type {Record<string, string>} */ (headers),
    ...(body.length > 0 && { body }),
    redirect: "manual",
  });
  const passed = Object.fromEntries(
    [...answer.headers].filter(([name]) => !["content-encoding", "content-length", "transfer-encoding"].includes(name)),
  );
  response.writeHead(answer.status, passed).end(Buffer.from(await answer.arrayBuffer()));
}).listen(PORT, "127.0.0.1", () => console.log(`Signing in at ${HERE}, in front of ${ENGAGE}`));
