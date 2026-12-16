"use client";
import { useActionState, useState } from "react";
import { createTournament } from "./actions";
import { Alert, Button, inputClass } from "@/components/ui";

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);

export function CreateTournamentForm() {
  const [state, action, pending] = useActionState(createTournament, {});
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      {state.error && <div className="sm:col-span-2"><Alert kind="error">{state.error}</Alert></div>}
      <label className="text-sm font-medium">
        Name
        <input name="name" required value={name} className={inputClass + " mt-1"}
          onChange={(e) => { setName(e.target.value); if (!slugTouched) setSlug(slugify(e.target.value)); }} />
      </label>
      <label className="text-sm font-medium">
        Short name (URL)
        <input name="slug" required value={slug} className={inputClass + " mt-1"}
          onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); }} />
      </label>
      <label className="text-sm font-medium">
        Format
        <select name="format" defaultValue="ap" className={inputClass + " mt-1"}>
          <option value="ap">Asian Parliamentary</option>
          <option value="bp">British Parliamentary</option>
          <option value="wsdc">World Schools</option>
        </select>
      </label>
      <div className="flex items-end">
        <Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create tournament"}</Button>
      </div>
    </form>
  );
}
