"use client";
import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/db/client-browser";
import { Alert, Button, Card, inputClass } from "@/components/ui";

/** Supabase's messages, in plainer words. */
function friendly(message: string): string {
  if (/invalid login credentials/i.test(message)) return "Wrong email or password.";
  if (/email not confirmed/i.test(message)) return "This account is not confirmed yet. In Supabase → Authentication → Users, confirm the user (or recreate it with “Auto Confirm User” ticked).";
  if (/rate limit/i.test(message)) return "Too many emails sent in the last hour. Wait, or log in with your password instead.";
  return message;
}

function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/admin";
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/admin";
  const [mode, setMode] = useState<"password" | "link">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(params.get("error") ? "That login link is invalid or expired. Log in with your password, or request a new link." : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("busy");
    setError(null);
    const auth = createSupabaseBrowserClient().auth;
    if (mode === "password") {
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) { setError(friendly(error.message)); setState("idle"); return; }
      // Full navigation so the server sees the new session cookie.
      window.location.assign(safeNext);
      return;
    }
    const { error } = await auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`, shouldCreateUser: false },
    });
    if (error) { setError(friendly(error.message)); setState("idle"); } else setState("sent");
  }

  if (state === "sent") {
    return <Card title="Tab room login"><Alert kind="success">Check {email} for a login link (also the Junk folder).</Alert></Card>;
  }
  return (
    <Card title="Tab room login">
      <form onSubmit={submit} className="space-y-3">
        {error && <Alert kind="error">{error}</Alert>}
        <label className="block text-sm font-medium">
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass + " mt-1"} autoComplete="username" />
        </label>
        {mode === "password" && (
          <label className="block text-sm font-medium">
            Password
            <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass + " mt-1"} autoComplete="current-password" />
          </label>
        )}
        <Button type="submit" disabled={state === "busy"} className="w-full">
          {state === "busy" ? "Please wait…" : mode === "password" ? "Log in" : "Email me a login link"}
        </Button>
        <button type="button" className="w-full text-center text-sm text-blue-700 underline"
          onClick={() => { setMode(mode === "password" ? "link" : "password"); setError(null); }}>
          {mode === "password" ? "Forgot your password? Email me a login link instead" : "Log in with a password instead"}
        </button>
      </form>
      <p className="mt-4 text-xs text-slate-500">
        No account yet? The tab director creates one in Supabase → Authentication → Users → Add user.
      </p>
    </Card>
  );
}

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-sm p-6 pt-16">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
