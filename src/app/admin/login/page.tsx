"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { createSupabaseBrowserClient } from "@/lib/db/client-browser";
import { Alert, Button, Card, inputClass } from "@/components/ui";

function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(params.get("error") ? "That login link is invalid or expired. Request a new one." : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setError(null);
    const next = params.get("next") ?? "/admin";
    const { error } = await createSupabaseBrowserClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (error) {
      setError(error.message);
      setState("idle");
    } else setState("sent");
  }

  return (
    <Card title="Tab room login">
      {state === "sent" ? (
        <Alert kind="success">Check {email} for a login link.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          {error && <Alert kind="error">{error}</Alert>}
          <label className="block text-sm font-medium">
            Email
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass + " mt-1"} autoComplete="email" />
          </label>
          <Button type="submit" disabled={state === "sending"} className="w-full">
            {state === "sending" ? "Sending…" : "Email me a login link"}
          </Button>
        </form>
      )}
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
