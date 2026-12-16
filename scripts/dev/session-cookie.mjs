// Prints a Supabase SSR auth cookie for a local test user (local stack only).
import { sign } from "./jwt.mjs";
const [sub, email] = process.argv.slice(2);
const now = Math.floor(Date.now() / 1000);
const access_token = sign({ sub, email, role: "authenticated", aud: "authenticated", exp: now + 3600 });
const session = { access_token, refresh_token: "local", token_type: "bearer", expires_in: 3600, expires_at: now + 3600,
  user: { id: sub, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
process.stdout.write("base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"));
