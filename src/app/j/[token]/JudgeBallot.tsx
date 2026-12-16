"use client";
/**
 * Mobile ballot. Everything typed is saved on the phone (localStorage) on
 * every change, so a refresh, a crash or a dead connection loses nothing.
 * Submission is idempotent (one client submission id per draft) and retried.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { JudgeAssignment } from "@/lib/services/ballots";
import { validateBallot, slotKey, teamTotals, type BallotIssue, type ScoreEntry } from "@/lib/engine/ballot/validate";
import { getFormat, type FormatId, type Side } from "@/lib/engine/formats";
import { cx } from "@/components/ui";

interface Slot {
  speakerId: string;
  score: string;
  iron: boolean;
}

interface Draft {
  slots: Record<string, Slot>;
  winner: Side | null;
  ranks: Partial<Record<Side, number>>;
  feedback: string;
  clientSubmissionId: string;
}

type Phase = "edit" | "confirm" | "sending" | "done";

const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));

function emptyDraft(a: JudgeAssignment): Draft {
  const slots: Record<string, Slot> = {};
  for (const t of a.debate?.teams ?? []) {
    for (let p = 1; p <= a.rules.speakersPerTeam; p++) {
      slots[slotKey(t.side, p, false)] = { speakerId: t.speakers[p - 1]?.id ?? "", score: "", iron: false };
    }
    if (a.rules.hasReply) slots[slotKey(t.side, 1, true)] = { speakerId: t.speakers[0]?.id ?? "", score: "", iron: false };
  }
  return { slots, winner: null, ranks: {}, feedback: "", clientSubmissionId: uuid() };
}

export function JudgeBallot({ token, initial }: { token: string; initial: JudgeAssignment }) {
  const [a, setA] = useState(initial);
  const storageKey = a.debate ? `ballot:${a.debate.id}:${a.judge.id}` : null;
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(initial));
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState<Phase>("edit");
  const [serverIssues, setServerIssues] = useState<BallotIssue[]>([]);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [online, setOnline] = useState(true);
  const [showErrors, setShowErrors] = useState(false);

  // Restore the saved draft for this debate.
  useEffect(() => {
    setLoaded(false);
    if (!storageKey) return;
    try {
      const saved = localStorage.getItem(storageKey);
      setDraft(saved ? { ...emptyDraft(a), ...JSON.parse(saved) } : emptyDraft(a));
    } catch {
      setDraft(emptyDraft(a));
    }
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (loaded && storageKey && !a.submitted) localStorage.setItem(storageKey, JSON.stringify(draft));
  }, [draft, loaded, storageKey, a.submitted]);

  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/judge/${token}`, { cache: "no-store" });
      if (res.ok) {
        setA(await res.json());
        setMessage(null);
      } else setMessage({ kind: "error", text: "Could not refresh. Check your connection." });
    } catch {
      setMessage({ kind: "error", text: "No connection. Try again when you have signal." });
    }
  }, [token]);

  const format = getFormat(a.tournament.format as FormatId);
  const ctx = useMemo(() => ({
    format,
    config: { speakerScore: a.rules.speakerScore, replyScore: a.rules.replyScore, allowLowPointWins: a.rules.allowLowPointWins },
    teams: (a.debate?.teams ?? []).map((t) => ({ side: t.side, teamId: t.teamId, speakerIds: t.speakers.map((s) => s.id) })),
    resultOnly: a.rules.resultOnly,
  }), [a, format]);

  const entries: ScoreEntry[] = useMemo(() => Object.entries(draft.slots).map(([k, v]) => {
    const [side, pos] = k.split(".");
    const isReply = pos === "reply";
    return {
      side: side as Side,
      position: isReply ? 1 : Number(pos),
      isReply,
      speakerId: v.speakerId || null,
      score: v.score.trim() === "" ? null : Number(v.score),
      iron: v.iron,
    };
  }), [draft.slots]);

  const input = { scores: a.rules.resultOnly ? [] : entries, winnerSide: draft.winner, ranks: draft.ranks };
  const { issues } = validateBallot(input, ctx);
  const allIssues = [...issues, ...serverIssues.filter((s) => !issues.some((i) => i.field === s.field))];
  const issueFor = (field: string) => allIssues.filter((i) => i.field === field);
  const totals = teamTotals(entries);

  const update = (k: string, patch: Partial<Slot>) => {
    setServerIssues([]);
    setDraft((d) => ({ ...d, slots: { ...d.slots, [k]: { ...d.slots[k], ...patch } } }));
  };

  async function submit() {
    setPhase("sending");
    setMessage(null);
    const payload = { debateId: a.debate!.id, clientSubmissionId: draft.clientSubmissionId, ...input, feedback: draft.feedback };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`/api/judge/${token}/ballot`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (storageKey) localStorage.removeItem(storageKey);
          setPhase("done");
          await refresh();
          return;
        }
        if (res.status === 422) {
          setServerIssues(data.issues ?? []);
          setShowErrors(true);
          setMessage({ kind: "error", text: data.message ?? "Please fix the highlighted fields." });
          setPhase("edit");
          return;
        }
        if (res.status >= 400 && res.status < 500) {
          setMessage({ kind: "error", text: data.message ?? "The ballot was not accepted." });
          setPhase("confirm");
          if (res.status === 409) await refresh();
          return;
        }
      } catch {
        // network error: retry below
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
    setMessage({ kind: "error", text: "Could not reach the server. Your scores are saved on this phone — tap Submit again when you have signal." });
    setPhase("confirm");
  }

  // ---- Layout ------------------------------------------------------------------
  const header = (
    <header className="sticky top-0 z-10 border-b bg-white/95 px-4 py-3 backdrop-blur">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs text-slate-500">{a.tournament.name}</p>
          <p className="truncate font-semibold">{a.judge.name}</p>
        </div>
        <button onClick={refresh} className="rounded border px-3 py-1.5 text-sm">Refresh</button>
      </div>
      {!online && <p className="mt-2 rounded bg-amber-100 px-2 py-1 text-sm text-amber-900">You are offline. Keep scoring — everything is saved on this phone.</p>}
    </header>
  );

  if (!a.debate || !a.round) {
    return (
      <div className="mx-auto min-h-screen max-w-md bg-white">
        {header}
        <main className="p-4">
          {message && <Banner {...message} />}
          <p className="text-slate-700">{a.reason ?? "No assignment yet."}</p>
          <p className="mt-2 text-sm text-slate-500">Tap Refresh when the next draw is released.</p>
        </main>
      </div>
    );
  }

  const d = a.debate;
  const roundInfo = (
    <section className="space-y-2 border-b p-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-lg font-semibold">{a.round.name}</h1>
        <span className="text-sm text-slate-600">{d.roomName ?? "Room TBC"}</span>
      </div>
      <div className="grid gap-1 text-sm">
        {d.teams.map((t) => (
          <div key={t.side} className="flex justify-between"><span className="text-slate-500">{t.sideLabel}</span><span className="font-medium">{t.teamName}</span></div>
        ))}
      </div>
      <p className="text-xs text-slate-500">Panel: {d.panel.map((p) => `${p.name}${p.role === "chair" ? " (chair)" : p.role === "trainee" ? " (trainee)" : ""}`).join(", ")}</p>
      {d.role === "trainee" && <p className="rounded bg-slate-100 p-2 text-xs">You are a trainee: your ballot is recorded for feedback but does not count.</p>}
      {a.motions.map((m, i) => (
        <div key={i} className="rounded bg-slate-50 p-2 text-sm">
          <p className="font-medium">{m.text}</p>
          {m.infoSlide && <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{m.infoSlide}</p>}
        </div>
      ))}
    </section>
  );

  if (a.submitted || phase === "done") {
    return (
      <div className="mx-auto min-h-screen max-w-md bg-white">
        {header}
        {roundInfo}
        <main className="space-y-3 p-4">
          <div className="rounded-lg border border-green-300 bg-green-50 p-4">
            <p className="text-lg font-semibold text-green-900">Ballot submitted ✓</p>
            <p className="mt-1 text-sm text-green-900">It is locked. If something needs to change, ask the tab room.</p>
          </div>
          {a.submitted && (
            <dl className="grid grid-cols-2 gap-1 text-sm">
              {d.teams.map((t) => (
                <div key={t.side} className="contents">
                  <dt className="text-slate-600">{t.teamName}</dt>
                  <dd className="text-right tabular-nums">
                    {a.submitted!.totals[t.side] ?? ""}{" "}
                    {a.submitted!.winnerSide === t.side ? "· Win" : a.submitted!.ranks?.[t.side] ? `· ${ordinal(a.submitted!.ranks[t.side]!)}` : ""}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </main>
      </div>
    );
  }

  const winnerChooser = a.rules.resultType === "winner" ? (
    <fieldset className="space-y-2">
      <legend className="font-semibold">Winner</legend>
      <div className="grid grid-cols-2 gap-2">
        {d.teams.map((t) => (
          <button key={t.side} type="button" onClick={() => { setServerIssues([]); setDraft((x) => ({ ...x, winner: t.side })); }}
            className={cx("rounded-lg border-2 p-3 text-left", draft.winner === t.side ? "border-blue-700 bg-blue-50" : "border-slate-200")}>
            <span className="block text-xs text-slate-500">{t.sideLabel}</span>
            <span className="font-medium">{t.teamName}</span>
            {!a.rules.resultOnly && <span className="block text-sm tabular-nums text-slate-600">{totals[t.side] ?? 0} pts</span>}
          </button>
        ))}
      </div>
      <FieldErrors issues={issueFor("winner")} show={showErrors} />
    </fieldset>
  ) : (
    <fieldset className="space-y-2">
      <legend className="font-semibold">Rankings</legend>
      {d.teams.map((t) => (
        <div key={t.side} className="flex items-center justify-between gap-2">
          <span className="text-sm"><span className="text-slate-500">{t.side.toUpperCase()}</span> {t.teamName}</span>
          <div className="flex gap-1">
            {[1, 2, 3, 4].map((r) => (
              <button key={r} type="button" onClick={() => setDraft((x) => ({ ...x, ranks: { ...x.ranks, [t.side]: r } }))}
                className={cx("h-9 w-9 rounded border text-sm", draft.ranks[t.side] === r ? "border-blue-700 bg-blue-700 text-white" : "")}>
                {r}
              </button>
            ))}
          </div>
        </div>
      ))}
      <FieldErrors issues={issueFor("ranks")} show={showErrors} />
    </fieldset>
  );

  if (phase === "confirm" || phase === "sending") {
    return (
      <div className="mx-auto min-h-screen max-w-md bg-white">
        {header}
        <main className="space-y-4 p-4">
          <h2 className="text-lg font-semibold">Check before submitting</h2>
          {message && <Banner {...message} />}
          <div className="divide-y rounded-lg border">
            {d.teams.map((t) => (
              <div key={t.side} className="p-3">
                <div className="flex justify-between font-medium">
                  <span>{t.teamName}</span>
                  <span className="tabular-nums">
                    {!a.rules.resultOnly && `${totals[t.side] ?? 0} pts`}
                    {draft.winner === t.side && <span className="ml-2 rounded bg-green-100 px-1.5 text-green-800">WIN</span>}
                    {draft.ranks[t.side] && <span className="ml-2 rounded bg-slate-100 px-1.5">{ordinal(draft.ranks[t.side]!)}</span>}
                  </span>
                </div>
                {!a.rules.resultOnly && (
                  <ul className="mt-1 text-sm text-slate-600">
                    {entries.filter((e) => e.side === t.side).sort((x, y) => Number(x.isReply) - Number(y.isReply) || x.position - y.position).map((e) => (
                      <li key={slotKey(e.side, e.position, e.isReply)} className="flex justify-between">
                        <span>{e.isReply ? "Reply" : a.rules.positionLabels[e.position - 1]}: {t.speakers.find((s) => s.id === e.speakerId)?.name}{e.iron ? " (iron)" : ""}</span>
                        <span className="tabular-nums">{e.score}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
          {draft.feedback && <p className="text-sm text-slate-600">Feedback: {draft.feedback}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setPhase("edit")} disabled={phase === "sending"} className="rounded-lg border p-3 font-medium">Back</button>
            <button onClick={submit} disabled={phase === "sending"} className="rounded-lg bg-blue-700 p-3 font-medium text-white disabled:bg-blue-300">
              {phase === "sending" ? "Sending…" : "Submit ballot"}
            </button>
          </div>
          <p className="text-xs text-slate-500">After submitting, the ballot is locked.</p>
        </main>
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-screen max-w-md bg-white pb-28">
      {header}
      {roundInfo}
      <main className="space-y-6 p-4">
        {message && <Banner {...message} />}
        {a.reason && <Banner kind="info" text={a.reason} />}
        {!a.rules.resultOnly && d.teams.map((t) => (
          <fieldset key={t.side} className="space-y-3">
            <legend className="flex w-full justify-between font-semibold">
              <span>{t.sideLabel}: {t.teamName}</span>
              <span className="tabular-nums text-slate-600">{totals[t.side] ?? 0}</span>
            </legend>
            {Array.from({ length: a.rules.speakersPerTeam }, (_, i) => i + 1).map((p) => {
              const k = slotKey(t.side, p, false);
              const slot = draft.slots[k];
              const duplicate = slot?.speakerId && Array.from({ length: p - 1 }, (_, j) => draft.slots[slotKey(t.side, j + 1, false)]?.speakerId).includes(slot.speakerId);
              return (
                <SpeechRow key={k} label={a.rules.positionLabels[p - 1]} speakers={t.speakers} slot={slot} range={a.rules.speakerScore}
                  onChange={(patch) => update(k, patch)} issues={issueFor(k)} showErrors={showErrors} ironOption={!!duplicate} />
              );
            })}
            {a.rules.hasReply && (() => {
              const k = slotKey(t.side, 1, true);
              const eligible = a.rules.replyEligiblePositions.map((p) => draft.slots[slotKey(t.side, p, false)]?.speakerId).filter(Boolean);
              const options = t.speakers.filter((s) => eligible.includes(s.id));
              return (
                <SpeechRow label="Reply" speakers={options.length ? options : t.speakers} slot={draft.slots[k]} range={a.rules.replyScore}
                  onChange={(patch) => update(k, patch)} issues={issueFor(k)} showErrors={showErrors} />
              );
            })()}
          </fieldset>
        ))}
        {winnerChooser}
        <FieldErrors issues={issueFor("totals")} show={showErrors || issues.some((i) => i.field === "totals")} />
        <label className="block">
          <span className="font-semibold">Feedback (optional)</span>
          <textarea value={draft.feedback} onChange={(e) => setDraft((x) => ({ ...x, feedback: e.target.value }))} rows={3}
            className="mt-1 w-full rounded-lg border p-2 text-base" placeholder="Notes for the tab room" />
        </label>
      </main>
      <div className="fixed inset-x-0 bottom-0 border-t bg-white p-3">
        <div className="mx-auto max-w-md">
          {showErrors && allIssues.length > 0 && <p className="mb-2 text-sm text-red-700">{allIssues.length} thing(s) to fix above.</p>}
          <button
            onClick={() => (allIssues.length ? setShowErrors(true) : setPhase("confirm"))}
            disabled={!a.canSubmit}
            className="w-full rounded-lg bg-blue-700 p-3 text-base font-semibold text-white disabled:bg-slate-300"
          >
            {a.canSubmit ? "Review ballot" : "Ballots are not open yet"}
          </button>
        </div>
      </div>
    </div>
  );
}

function SpeechRow({ label, speakers, slot, range, onChange, issues, showErrors, ironOption }: {
  label: string;
  speakers: { id: string; name: string }[];
  slot: Slot | undefined;
  range: { min: number; max: number; step: number };
  onChange: (patch: Partial<Slot>) => void;
  issues: BallotIssue[];
  showErrors: boolean;
  ironOption?: boolean;
}) {
  const bad = showErrors && issues.length > 0;
  return (
    <div className={cx("rounded-lg border p-2", bad ? "border-red-400 bg-red-50" : "border-slate-200")}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <span className="block text-xs text-slate-500">{label}</span>
          <select value={slot?.speakerId ?? ""} onChange={(e) => onChange({ speakerId: e.target.value, iron: false })}
            className="w-full truncate rounded border bg-white p-2 text-base">
            <option value="">— choose —</option>
            {speakers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <input
          inputMode="decimal"
          type="number"
          min={range.min}
          max={range.max}
          step={range.step}
          placeholder={`${range.min}–${range.max}`}
          value={slot?.score ?? ""}
          onChange={(e) => onChange({ score: e.target.value })}
          aria-label={`${label} score`}
          className="w-20 rounded border p-2 text-center text-lg tabular-nums"
        />
      </div>
      {ironOption && (
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={slot?.iron ?? false} onChange={(e) => onChange({ iron: e.target.checked })} className="h-5 w-5" />
          Iron-person (this speaker speaks twice)
        </label>
      )}
      <FieldErrors issues={issues} show={showErrors} />
    </div>
  );
}

function FieldErrors({ issues, show }: { issues: BallotIssue[]; show: boolean }) {
  if (!show || !issues.length) return null;
  return <ul className="mt-1 text-sm text-red-700">{issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>;
}

function Banner({ kind, text }: { kind: "error" | "info"; text: string }) {
  return <p role={kind === "error" ? "alert" : "status"} className={cx("rounded-lg p-3 text-sm", kind === "error" ? "bg-red-50 text-red-800" : "bg-blue-50 text-blue-900")}>{text}</p>;
}

const ordinal = (n: number) => ["1st", "2nd", "3rd", "4th"][n - 1] ?? `${n}`;
