"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { TournamentConfig, TeamTiebreaker } from "@/lib/engine/config";
import { TEAM_TIEBREAKERS } from "@/lib/engine/config";
import { Button, inputClass } from "@/components/ui";
import { saveSettingsAction } from "../actions";

const TB_LABELS: Record<TeamTiebreaker, string> = {
  points: "Wins / team points",
  speaker_total: "Total speaker points",
  margin: "Total margins",
  head_to_head: "Head-to-head",
  draw_strength: "Draw strength",
};

export function SettingsForm({ slug, config, disabled, hasReply }: { slug: string; format: string; config: TournamentConfig; disabled: boolean; hasReply: boolean }) {
  const [c, setC] = useState(config);
  const [silent, setSilent] = useState(config.silentRounds.join(", "));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const num = (v: string) => (v === "" ? NaN : Number(v));
  const set = <K extends keyof TournamentConfig>(k: K, v: TournamentConfig[K]) => setC({ ...c, [k]: v });
  const tbs = c.teamTiebreakers as TeamTiebreaker[];
  const move = (i: number, dir: -1 | 1) => {
    const next = [...tbs];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    set("teamTiebreakers", next as TournamentConfig["teamTiebreakers"]);
  };

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault();
      const silentRounds = silent.split(/[,\s]+/).filter(Boolean).map(Number);
      start(async () => {
        const r = await saveSettingsAction(slug, { ...c, silentRounds });
        setMsg({ ok: r.ok, text: r.message ?? "" });
        router.refresh();
      });
    }}>
      <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm">Preliminary rounds<input type="number" min={1} max={20} value={c.prelimRounds} onChange={(e) => set("prelimRounds", num(e.target.value))} className={inputClass} /></label>
        <label className="text-sm">Breaking teams<input type="number" min={2} value={c.breakSize} onChange={(e) => set("breakSize", num(e.target.value))} className={inputClass} /></label>
        <label className="text-sm">Silent rounds (e.g. 5)<input value={silent} onChange={(e) => setSilent(e.target.value)} className={inputClass} placeholder="none" /></label>

        <div className="text-sm">Speaker scores
          <div className="flex gap-1">
            <input type="number" step="any" value={c.speakerScore.min} onChange={(e) => set("speakerScore", { ...c.speakerScore, min: num(e.target.value) })} className={inputClass} aria-label="minimum" />
            <input type="number" step="any" value={c.speakerScore.max} onChange={(e) => set("speakerScore", { ...c.speakerScore, max: num(e.target.value) })} className={inputClass} aria-label="maximum" />
            <input type="number" step="any" value={c.speakerScore.step} onChange={(e) => set("speakerScore", { ...c.speakerScore, step: num(e.target.value) })} className={inputClass} aria-label="step" />
          </div>
          <span className="text-xs text-slate-500">min · max · step</span>
        </div>
        {hasReply && (
          <div className="text-sm">Reply scores
            <div className="flex gap-1">
              <input type="number" step="any" value={c.replyScore.min} onChange={(e) => set("replyScore", { ...c.replyScore, min: num(e.target.value) })} className={inputClass} aria-label="reply minimum" />
              <input type="number" step="any" value={c.replyScore.max} onChange={(e) => set("replyScore", { ...c.replyScore, max: num(e.target.value) })} className={inputClass} aria-label="reply maximum" />
              <input type="number" step="any" value={c.replyScore.step} onChange={(e) => set("replyScore", { ...c.replyScore, step: num(e.target.value) })} className={inputClass} aria-label="reply step" />
            </div>
            <span className="text-xs text-slate-500">min · max · step</span>
          </div>
        )}
        <label className="text-sm">Judges per room (voting)
          <select value={c.allocation.defaultPanelSize} onChange={(e) => set("allocation", { ...c.allocation, defaultPanelSize: Number(e.target.value) })} className={inputClass}>
            <option value={1}>1 (single judge)</option>
            <option value={3}>3 (panel; lower rooms get 1 if judges run short)</option>
          </select>
        </label>

        <label className="text-sm">Round 1 draw
          <select value={c.roundOneMethod} onChange={(e) => set("roundOneMethod", e.target.value as "random" | "seeded")} className={inputClass}>
            <option value="random">Random</option>
            <option value="seeded">Seeded (uses team seeds)</option>
          </select>
        </label>
        <label className="text-sm">Pairing within brackets
          <select value={c.pairing.method} onChange={(e) => set("pairing", { ...c.pairing, method: e.target.value as "fold" | "high_high" })} className={inputClass}>
            <option value="fold">Fold (top vs bottom)</option>
            <option value="high_high">High–high (1v2, 3v4…)</option>
          </select>
        </label>
        <label className="text-sm">Same-institution teams
          <select value={c.pairing.institutionConflict} onChange={(e) => set("pairing", { ...c.pairing, institutionConflict: e.target.value as "hard" | "soft" })} className={inputClass}>
            <option value="hard">Never meet (hard rule)</option>
            <option value="soft">Avoid if possible (soft)</option>
          </select>
        </label>
        <label className="text-sm">Panel speaker scores
          <select value={c.panelSpeakerAveraging} onChange={(e) => set("panelSpeakerAveraging", e.target.value as "majority" | "all")} className={inputClass}>
            <option value="majority">Average of majority judges</option>
            <option value="all">Average of all voting judges</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.allowLowPointWins} onChange={(e) => set("allowLowPointWins", e.target.checked)} /> Allow a single judge to give a low-point win</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.allowPanelLowPointWins} onChange={(e) => set("allowPanelLowPointWins", e.target.checked)} /> Allow panel low-point wins (majority decides)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.allocation.avoidRepeatJudgeTeam} onChange={(e) => set("allocation", { ...c.allocation, avoidRepeatJudgeTeam: e.target.checked })} /> Avoid giving a judge the same team twice</label>
      </fieldset>

      <fieldset disabled={disabled}>
        <legend className="text-sm font-medium">Team ranking order (first = most important)</legend>
        <ol className="mt-2 space-y-1">
          {tbs.map((t, i) => (
            <li key={t} className="flex items-center gap-2 text-sm">
              <span className="w-5 text-slate-500">{i + 1}.</span>
              <span className="w-48">{TB_LABELS[t]}</span>
              {i > 1 && <button type="button" onClick={() => move(i, -1)} className="rounded border px-2">↑</button>}
              {i > 0 && i < tbs.length - 1 && <button type="button" onClick={() => move(i, 1)} className="rounded border px-2">↓</button>}
              {i > 0 && <button type="button" onClick={() => set("teamTiebreakers", tbs.filter((x) => x !== t) as TournamentConfig["teamTiebreakers"])} className="text-xs text-red-700">remove</button>}
            </li>
          ))}
        </ol>
        {TEAM_TIEBREAKERS.filter((t) => !tbs.includes(t)).map((t) => (
          <button key={t} type="button" onClick={() => set("teamTiebreakers", [...tbs, t] as unknown as TournamentConfig["teamTiebreakers"])} className="mr-2 mt-2 rounded border px-2 py-0.5 text-xs">+ {TB_LABELS[t]}</button>
        ))}
      </fieldset>

      {!disabled && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save settings"}</Button>
          {msg && <span className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</span>}
        </div>
      )}
    </form>
  );
}
