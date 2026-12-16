"use client";
/**
 * Per-room ballots for the tab room: status, each judge's ballot, and a form
 * to enter or correct a ballot (every save is a new version in the audit log).
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { DebateStatus } from "@/lib/db/types";
import type { TeamResult } from "@/lib/engine/results/debate-result";
import { validateBallot, slotKey, teamTotals, type ScoreEntry, type BallotIssue } from "@/lib/engine/ballot/validate";
import { getFormat, type FormatId, type Side } from "@/lib/engine/formats";
import { Alert, Button, cx, inputClass } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";
import { adminBallotAction, discardBallotAction } from "../../actions";

export interface BallotsPanelDebate {
  id: string;
  room: string;
  status: DebateStatus;
  issues: string[];
  received: number;
  expected: number;
  teams: { side: Side; sideLabel: string; teamId: string; name: string; speakers: { id: string; name: string }[]; result: TeamResult | null }[];
  judges: { id: string; name: string; role: string }[];
  ballots: {
    id: string; adjudicatorId: string | null; judge: string; version: number; winnerSide: Side | null;
    ranks: Partial<Record<Side, number>> | null; feedback: string | null; submittedAt: string; scores: ScoreEntry[];
  }[];
}

interface Rules {
  speakerScore: { min: number; max: number; step: number };
  replyScore: { min: number; max: number; step: number };
  allowLowPointWins: boolean;
}

export function BallotsPanel({ slug, debates, resultType, resultOnly, rules, format, locked, canDiscard }: {
  slug: string; debates: BallotsPanelDebate[]; resultType: "winner" | "ranks"; resultOnly: boolean; rules: Rules;
  format: string; locked: boolean; canDiscard: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const shown = filter === "all" ? debates : debates.filter((d) => d.status !== "submitted" && d.status !== "confirmed");
  return (
    <div className="space-y-3">
      <div className="flex gap-2 text-sm">
        <button onClick={() => setFilter("all")} className={cx("rounded px-2 py-1", filter === "all" && "bg-slate-200")}>All rooms</button>
        <button onClick={() => setFilter("attention")} className={cx("rounded px-2 py-1", filter === "attention" && "bg-slate-200")}>Needs attention</button>
      </div>
      {locked && <Alert kind="info">Results are confirmed. Re-open the round to change ballots.</Alert>}
      {shown.map((d) => (
        <div key={d.id} className={cx("rounded-lg border", d.status === "conflict" && "border-red-300")}>
          <button onClick={() => setOpen(open === d.id ? null : d.id)} className="flex w-full flex-wrap items-center gap-3 px-3 py-2 text-left">
            <span className="w-24 font-medium">{d.room}</span>
            <span className="flex-1 text-sm">
              {d.teams.map((t) => (
                <span key={t.side} className={cx("mr-3", t.result?.win && "font-semibold")}>
                  {t.name}{t.result && <span className="ml-1 tabular-nums text-slate-500">{t.result.speakerTotal ?? ""}{resultType === "ranks" ? ` · ${t.result.points}pts` : t.result.win ? " · W" : ""}</span>}
                </span>
              ))}
            </span>
            <span className="text-sm tabular-nums text-slate-500">{d.received}/{d.expected}</span>
            <StatusBadge status={d.status} />
          </button>
          {d.issues.length > 0 && <p className="px-3 pb-2 text-sm text-red-700">{d.issues.join("; ")}</p>}
          {open === d.id && (
            <div className="space-y-4 border-t p-3">
              <BallotList d={d} slug={slug} canDiscard={canDiscard && !locked} />
              {!locked && <AdminBallotForm slug={slug} d={d} resultType={resultType} resultOnly={resultOnly} rules={rules} format={format} />}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function BallotList({ d, slug, canDiscard }: { d: BallotsPanelDebate; slug: string; canDiscard: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!d.ballots.length) return <p className="text-sm text-slate-500">No ballots yet.</p>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {d.ballots.map((b) => {
        const totals = teamTotals(b.scores);
        return (
          <div key={b.id} className="rounded border bg-slate-50 p-2 text-sm">
            <div className="flex justify-between">
              <span className="font-medium">{b.judge}</span>
              <span className="text-xs text-slate-500">v{b.version} · {new Date(b.submittedAt).toLocaleTimeString()}</span>
            </div>
            {d.teams.map((t) => (
              <div key={t.side} className="flex justify-between">
                <span>{t.name}</span>
                <span className="tabular-nums">{totals[t.side] ?? ""} {b.winnerSide === t.side ? "W" : b.ranks?.[t.side] ? `#${b.ranks[t.side]}` : ""}</span>
              </div>
            ))}
            {b.feedback && <p className="mt-1 text-xs text-slate-600">“{b.feedback}”</p>}
            {canDiscard && (
              <button disabled={pending} className="mt-1 text-xs text-red-700 underline"
                onClick={() => {
                  const reason = window.prompt("Why discard this ballot? (recorded in the audit log)");
                  if (!reason) return;
                  start(async () => { await discardBallotAction(slug, b.id, reason); router.refresh(); });
                }}>
                Discard
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AdminBallotForm({ slug, d, resultType, resultOnly, rules, format }: {
  slug: string; d: BallotsPanelDebate; resultType: "winner" | "ranks"; resultOnly: boolean; rules: Rules; format: string;
}) {
  const fmt = getFormat(format as FormatId);
  const voters = d.judges.filter((j) => j.role !== "trainee");
  const [who, setWho] = useState<string>(voters[0]?.id ?? "consensus");
  const existing = d.ballots.find((b) => (who === "consensus" ? b.adjudicatorId === null : b.adjudicatorId === who));
  const blank = () => {
    const out: Record<string, { speakerId: string; score: string; iron: boolean }> = {};
    for (const t of d.teams) {
      for (let p = 1; p <= fmt.speakersPerTeam; p++) out[slotKey(t.side, p, false)] = { speakerId: t.speakers[p - 1]?.id ?? "", score: "", iron: false };
      if (fmt.hasReply) out[slotKey(t.side, 1, true)] = { speakerId: t.speakers[0]?.id ?? "", score: "", iron: false };
    }
    for (const s of existing?.scores ?? []) out[slotKey(s.side, s.position, s.isReply)] = { speakerId: s.speakerId ?? "", score: String(s.score ?? ""), iron: !!s.iron };
    return out;
  };
  const [slots, setSlots] = useState(blank);
  const [winner, setWinner] = useState<Side | null>(existing?.winnerSide ?? null);
  const [ranks, setRanks] = useState<Partial<Record<Side, number>>>(existing?.ranks ?? {});
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<BallotIssue[]>([]);
  const [pending, start] = useTransition();
  const router = useRouter();

  const scores: ScoreEntry[] = Object.entries(slots).map(([k, v]) => {
    const [side, pos] = k.split(".");
    return { side: side as Side, position: pos === "reply" ? 1 : Number(pos), isReply: pos === "reply", speakerId: v.speakerId || null, score: v.score === "" ? null : Number(v.score), iron: v.iron };
  });
  const input = { scores: resultOnly ? [] : scores, winnerSide: winner, ranks };
  const { issues } = validateBallot(input, {
    format: fmt, config: rules, resultOnly,
    teams: d.teams.map((t) => ({ side: t.side, teamId: t.teamId, speakerIds: t.speakers.map((s) => s.id) })),
  });
  const totals = teamTotals(scores);
  const all = [...issues, ...serverIssues];

  const save = () => start(async () => {
    const r = await adminBallotAction(slug, { ...input, debateId: d.id, adjudicatorId: who === "consensus" ? null : who, reason: reason || null });
    setMsg({ ok: r.ok, text: r.message ?? "" });
    setServerIssues(r.issues ?? []);
    if (r.ok) router.refresh();
  });

  return (
    <div className="space-y-3 rounded border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Enter / correct ballot for</span>
        <select value={who} onChange={(e) => { setWho(e.target.value); setMsg(null); }} className="rounded border px-2 py-1">
          {voters.map((j) => <option key={j.id} value={j.id}>{j.name} ({j.role})</option>)}
          <option value="consensus">Tab room decision (overrides all judges)</option>
        </select>
        <button className="text-xs text-blue-700 underline" onClick={() => { setSlots(blank()); setWinner(existing?.winnerSide ?? null); setRanks(existing?.ranks ?? {}); }}>
          Load {existing ? "existing ballot" : "blank"}
        </button>
      </div>
      {!resultOnly && (
        <div className="grid gap-3 md:grid-cols-2">
          {d.teams.map((t) => (
            <div key={t.side} className="space-y-1">
              <p className="text-sm font-medium">{t.sideLabel}: {t.name} <span className="tabular-nums text-slate-500">({totals[t.side] ?? 0})</span></p>
              {Object.keys(slots).filter((k) => k.startsWith(`${t.side}.`)).sort((a, b) => (a.endsWith("reply") ? 1 : 0) - (b.endsWith("reply") ? 1 : 0) || a.localeCompare(b)).map((k) => {
                const bad = all.some((i) => i.field === k);
                return (
                  <div key={k} className="flex items-center gap-1">
                    <span className="w-12 text-xs text-slate-500">{k.endsWith("reply") ? "Reply" : `#${k.split(".")[1]}`}</span>
                    <select value={slots[k].speakerId} onChange={(e) => setSlots({ ...slots, [k]: { ...slots[k], speakerId: e.target.value } })} className="flex-1 rounded border px-1 py-1 text-sm">
                      <option value="">—</option>
                      {t.speakers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    <input type="number" step="any" value={slots[k].score} onChange={(e) => setSlots({ ...slots, [k]: { ...slots[k], score: e.target.value } })}
                      className={cx("w-20 rounded border px-1 py-1 text-right text-sm", bad && "border-red-500 bg-red-50")} />
                    {!k.endsWith("reply") && (
                      <label className="text-xs" title="Iron-person (second speech by the same speaker)">
                        <input type="checkbox" checked={slots[k].iron} onChange={(e) => setSlots({ ...slots, [k]: { ...slots[k], iron: e.target.checked } })} /> iron
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {resultType === "winner" ? (
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="font-medium">Winner:</span>
          {d.teams.map((t) => (
            <label key={t.side} className="flex items-center gap-1"><input type="radio" checked={winner === t.side} onChange={() => setWinner(t.side)} /> {t.name}</label>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-3 text-sm">
          {d.teams.map((t) => (
            <label key={t.side} className="flex items-center gap-1">{t.name}
              <select value={ranks[t.side] ?? ""} onChange={(e) => setRanks({ ...ranks, [t.side]: Number(e.target.value) })} className="rounded border px-1">
                <option value="">–</option>{[1, 2, 3, 4].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the change (saved in the audit log)" className={inputClass} />
      {all.length > 0 && <ul className="text-sm text-red-700">{[...new Set(all.map((i) => i.message))].map((m) => <li key={m}>• {m}</li>)}</ul>}
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={pending || issues.length > 0}>{pending ? "Saving…" : existing ? "Save new version" : "Save ballot"}</Button>
        {msg && <span className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</span>}
      </div>
    </div>
  );
}
