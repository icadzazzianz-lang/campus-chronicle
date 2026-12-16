"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, inputClass } from "@/components/ui";
import { addMemberAction, deleteTournamentAction } from "../actions";

export function MembersForm({ slug }: { slug: string }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"tab_director" | "tab_assistant">("tab_assistant");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      start(async () => { const r = await addMemberAction(slug, email, role); setMsg({ ok: r.ok, text: r.message ?? "" }); if (r.ok) setEmail(""); });
    }}>
      <label className="text-sm">Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} /></label>
      <label className="text-sm">Role
        <select value={role} onChange={(e) => setRole(e.target.value as typeof role)} className={inputClass}>
          <option value="tab_assistant">Tab assistant</option>
          <option value="tab_director">Tab director</option>
        </select>
      </label>
      <Button type="submit" variant="secondary" disabled={pending}>Add</Button>
      {msg && <span className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</span>}
    </form>
  );
}

export function DangerZone({ slug, name }: { slug: string; name: string }) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="space-y-2">
      <p className="text-sm">Delete this tournament and everything in it. This cannot be undone. Type <b>{name}</b> to confirm.</p>
      <div className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
        <Button variant="danger" disabled={pending || text !== name} onClick={() => start(async () => {
          const r = await deleteTournamentAction(slug, text);
          if (r.ok) router.push("/admin"); else setMsg(r.message ?? "Failed");
        })}>Delete</Button>
      </div>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
    </div>
  );
}
