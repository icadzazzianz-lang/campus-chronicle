"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, inputClass } from "@/components/ui";
import { setMotionAction } from "../../actions";

export function MotionForm({ slug, roundId, text, infoSlide, disabled }: { slug: string; roundId: string; text: string; infoSlide: string; disabled: boolean }) {
  const [t, setT] = useState(text);
  const [info, setInfo] = useState(infoSlide);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setMotionAction(slug, roundId, t, info);
          setMsg({ ok: r.ok, text: r.message ?? "" });
          router.refresh();
        });
      }}
    >
      <input value={t} onChange={(e) => setT(e.target.value)} disabled={disabled} placeholder="This House would…" className={inputClass} />
      <textarea value={info} onChange={(e) => setInfo(e.target.value)} disabled={disabled} rows={2} placeholder="Info slide (optional)" className={inputClass} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" disabled={disabled || pending}>{pending ? "Saving…" : "Save motion"}</Button>
        {msg && <span className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</span>}
        <span className="text-xs text-slate-500">Hidden from judges and the public until you click “Release motion”.</span>
      </div>
    </form>
  );
}
