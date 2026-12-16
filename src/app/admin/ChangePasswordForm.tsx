"use client";
import { useActionState, useEffect, useRef } from "react";
import { changePassword } from "./actions";
import { Alert, Button, inputClass } from "@/components/ui";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePassword, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) form.current?.reset(); }, [state]);
  return (
    <form ref={form} action={action} className="grid gap-3 sm:grid-cols-2">
      {state.error && <div className="sm:col-span-2"><Alert kind="error">{state.error}</Alert></div>}
      {state.ok && <div className="sm:col-span-2"><Alert kind="success">Password changed.</Alert></div>}
      <label className="text-sm font-medium">
        New password
        <input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputClass + " mt-1"} />
      </label>
      <label className="text-sm font-medium">
        Repeat new password
        <input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={inputClass + " mt-1"} />
      </label>
      <div className="sm:col-span-2"><Button type="submit" variant="secondary" disabled={pending}>{pending ? "Saving…" : "Change password"}</Button></div>
    </form>
  );
}
