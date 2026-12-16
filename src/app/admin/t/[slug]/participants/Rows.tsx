"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { rotateTokenAction, updateJudgeAction, updateTeamAction } from "../actions";

export function JudgeControls({ slug, id, rating, active, link, director }: { slug: string; id: string; rating: number; active: boolean; link: string; director: boolean }) {
  const [r, setR] = useState(String(rating));
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) => start(async () => { const res = await fn(); setMsg(res.ok ? res.message ?? null : res.message ?? "Failed"); router.refresh(); });
  if (!director) return <span className="tabular-nums">{rating.toFixed(1)}</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="number" min={0} max={10} step={0.1} value={r} onChange={(e) => setR(e.target.value)} disabled={pending}
        onBlur={() => Number(r) !== rating && run(() => updateJudgeAction(slug, id, { rating: Number(r) }))}
        className="w-16 rounded border px-1 py-0.5 text-right tabular-nums" aria-label="rating" />
      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={active} disabled={pending} onChange={(e) => run(() => updateJudgeAction(slug, id, { active: e.target.checked }))} /> available</label>
      <button className="text-xs text-blue-700 underline" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? "copied ✓" : "copy link"}</button>
      <button className="text-xs text-slate-600 underline" disabled={pending}
        onClick={() => window.confirm("Create a new private link? The old link stops working.") && run(() => rotateTokenAction(slug, id))}>new link</button>
      {msg && <span className="text-xs text-slate-600">{msg}</span>}
    </div>
  );
}

export function TeamControls({ slug, id, active, swing }: { slug: string; id: string; active: boolean; swing: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (patch: { active?: boolean; is_swing?: boolean }) => start(async () => { await updateTeamAction(slug, id, patch); router.refresh(); });
  return (
    <div className="flex gap-3 text-xs">
      <label className="flex items-center gap-1"><input type="checkbox" checked={active} disabled={pending} onChange={(e) => run({ active: e.target.checked })} /> competing</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={swing} disabled={pending} onChange={(e) => run({ is_swing: e.target.checked })} /> swing</label>
    </div>
  );
}
