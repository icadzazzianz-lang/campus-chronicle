// Local stand-in for the Supabase API gateway: /rest/v1 → PostgREST, and a
// minimal /auth/v1/user that trusts our locally signed JWTs. Test use only.
import http from "node:http";
import { decode, sign } from "./jwt.mjs";
const PORT = Number(process.env.GATEWAY_PORT ?? 54321);
const PGRST = process.env.PGRST_URL ?? "http://127.0.0.1:54322";

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  // Browsers call the auth API directly (like hosted Supabase): allow CORS.
  res.setHeader("access-control-allow-origin", req.headers.origin ?? "*");
  res.setHeader("access-control-allow-headers", req.headers["access-control-request-headers"] ?? "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  if (url.pathname === "/auth/v1/user") {
    const claims = decode((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    if (!claims?.sub) { res.writeHead(401, { "content-type": "application/json" }); return res.end('{"message":"invalid token"}'); }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ id: claims.sub, aud: "authenticated", role: "authenticated", email: claims.email ?? "", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }));
  }
  // Password login for local tests: LOCAL_USERS="email:password:uuid,..."
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    const chunks = []; for await (const c of req) chunks.push(c);
    const { email, password } = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const users = (process.env.LOCAL_USERS ?? "").split(",").filter(Boolean).map((x) => x.split(":"));
    const u = users.find(([e, p]) => e === email && p === password);
    if (!u) { res.writeHead(400, { "content-type": "application/json" }); return res.end('{"error":"invalid_grant","error_description":"Invalid login credentials","code":"invalid_credentials","message":"Invalid login credentials"}'); }
    const now = Math.floor(Date.now() / 1000);
    const user = { id: u[2], email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ access_token: sign({ sub: u[2], email, role: "authenticated", aud: "authenticated", exp: now + 3600 }), token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "local", user }));
  }
  if (url.pathname.startsWith("/auth/v1/")) { res.writeHead(200, { "content-type": "application/json" }); return res.end("{}"); }
  if (!url.pathname.startsWith("/rest/v1")) { res.writeHead(404); return res.end(); }
  const target = PGRST + url.pathname.slice("/rest/v1".length) + url.search;
  const headers = { ...req.headers };
  delete headers.host; delete headers.apikey; delete headers["content-length"];
  // Supabase sends the anon key as the bearer when there is no session.
  if (!headers.authorization && req.headers.apikey) headers.authorization = `Bearer ${req.headers.apikey}`;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    const r = await fetch(target, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const out = {};
    r.headers.forEach((v, k) => { if (!["content-encoding", "transfer-encoding", "content-length"].includes(k)) out[k] = v; });
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(502); res.end(String(e));
  }
}).listen(PORT, "127.0.0.1", () => console.log(`fake supabase on http://127.0.0.1:${PORT}`));
