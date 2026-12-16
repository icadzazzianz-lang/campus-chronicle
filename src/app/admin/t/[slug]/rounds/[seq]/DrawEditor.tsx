"use client";
/**
 * Draft draw editor. Swap teams or judges by dragging one onto another, or
 * (on touch screens) by tapping one and then the other. Every change is
 * re-checked on the server and rule warnings are shown live.
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { DrawDebate, DrawWarning, AdjRole } from "@/lib/engine/types";
import { Alert, Button, cx } from "@/components/ui";
import { checkDrawAction, saveDrawAction } from "../../actions";

export interface EditorData {
  sides: string[];
  sideLabels: Record<string, string>;
  teams: Record<string, { name: string; institution: string }>;
  judges: Record<string, { name: string; rating: number; institution: string }>;
  rooms: { id: string; name: string }[];
  standby: string[];
}

type Sel =
  | { kind: "team"; d: number; i: number }
  | { kind: "judge"; d: number | "standby"; id: string };

export function DrawEditor({ slug, roundId, editable, initial, initialWarnings, data }: {
  slug: string;
  roundId: string;
  editable: boolean;
  initial: DrawDebate[];
  initialWarnings: DrawWarning[];
  data: EditorData;
}) {
  const [debates, setDebates] = useState(initial);
  const [standby, setStandby] = useState(data.standby);
  const [warnings, setWarnings] = useState(initialWarnings);
  const [sel, setSel] = useState<Sel | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset when the server sends a new draw (after regenerate/save).
  useEffect(() => { setDebates(initial); setStandby(data.standby); setWarnings(initialWarnings); setDirty(false); }, [initial, data.standby, initialWarnings]);

  function commit(next: DrawDebate[], nextStandby = standby) {
    setDebates(next);
    setStandby(nextStandby);
    setDirty(true);
    setSel(null);
    if (checkTimer.current) clearTimeout(checkTimer.current);
    checkTimer.current = setTimeout(async () => setWarnings(await checkDrawAction(slug, roundId, next)), 300);
  }

  const clone = () => debates.map((d) => ({ ...d, teams: d.teams.map((t) => ({ ...t })), adjudicators: d.adjudicators.map((a) => ({ ...a })) }));

  function act(a: Sel, b: Sel) {
    if (a.kind === "team" && b.kind === "team") {
      const next = clone();
      const x = next[a.d].teams[a.i], y = next[b.d].teams[b.i];
      [x.teamId, y.teamId] = [y.teamId, x.teamId];
      commit(next);
    } else if (a.kind === "judge" && b.kind === "judge") {
      const next = clone();
      let sb = [...standby];
      const seat = (s: Sel & { kind: "judge" }) => (s.d === "standby" ? null : next[s.d].adjudicators.find((x) => x.adjudicatorId === s.id)!);
      const sa = seat(a), sbb = seat(b);
      if (sa && sbb) [sa.adjudicatorId, sbb.adjudicatorId] = [sbb.adjudicatorId, sa.adjudicatorId];
      else if (sa && !sbb) { sb = sb.map((id) => (id === b.id ? a.id : id)); sa.adjudicatorId = b.id; }
      else if (!sa && sbb) { sb = sb.map((id) => (id === a.id ? b.id : id)); sbb.adjudicatorId = a.id; }
      commit(next, sb);
    } else {
      setSel(b);
    }
  }

  function moveJudgeTo(s: Sel & { kind: "judge" }, target: number | "standby") {
    if (s.d === target) return setSel(null);
    const next = clone();
    let sb = [...standby];
    let role: AdjRole = "panellist";
    if (s.d === "standby") sb = sb.filter((x) => x !== s.id);
    else {
      role = next[s.d].adjudicators.find((x) => x.adjudicatorId === s.id)?.role ?? "panellist";
      next[s.d].adjudicators = next[s.d].adjudicators.filter((x) => x.adjudicatorId !== s.id);
    }
    if (target === "standby") sb = [s.id, ...sb];
    else {
      const hasChair = next[target].adjudicators.some((x) => x.role === "chair");
      next[target].adjudicators.push({ adjudicatorId: s.id, role: hasChair ? (role === "chair" ? "panellist" : role) : "chair" });
    }
    commit(next, sb);
  }

  const click = (s: Sel) => {
    if (!editable) return;
    if (!sel) return setSel(s);
    if (JSON.stringify(sel) === JSON.stringify(s)) return setSel(null);
    act(sel, s);
  };

  const dragProps = (s: Sel) => editable ? {
    draggable: true,
    onDragStart: (e: React.DragEvent) => e.dataTransfer.setData("text/plain", JSON.stringify(s)),
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      try { act(JSON.parse(e.dataTransfer.getData("text/plain")), s); } catch { /* ignore */ }
    },
  } : {};

  const dropZone = (target: number | "standby") => editable ? {
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      try {
        const s = JSON.parse(e.dataTransfer.getData("text/plain")) as Sel;
        if (s.kind === "judge") moveJudgeTo(s, target);
      } catch { /* ignore */ }
    },
  } : {};

  const isSel = (s: Sel) => sel !== null && JSON.stringify(sel) === JSON.stringify(s);
  const errors = warnings.filter((w) => w.severity === "error");
  const general = warnings.filter((w) => w.debateIndex === undefined);

  const save = () => start(async () => {
    const r = await saveDrawAction(slug, roundId, debates);
    setMsg({ ok: r.ok, text: r.message ?? "" });
    if (r.ok) { setDirty(false); if (r.warnings) setWarnings(r.warnings); router.refresh(); }
  });

  return (
    <div className="space-y-4">
      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={!dirty || pending}>{pending ? "Saving…" : dirty ? "Save changes" : "Saved"}</Button>
          {dirty && <Button variant="secondary" onClick={() => { setDebates(initial); setStandby(data.standby); setWarnings(initialWarnings); setDirty(false); }}>Undo changes</Button>}
          {msg && <span className={msg.ok ? "text-sm text-green-700" : "text-sm text-red-700"}>{msg.text}</span>}
          <span className="text-xs text-slate-500">Drag a team or judge onto another to swap them (or tap one, then the other). Drag a judge onto a room to move them.</span>
        </div>
      )}
      {dirty && <Alert kind="warning">Unsaved changes — save before releasing the draw.</Alert>}
      {errors.length > 0 && <Alert kind="error"><b>{errors.length} problem(s) must be fixed before release.</b></Alert>}
      {general.length > 0 && (
        <ul className="space-y-1 text-sm">
          {general.map((w, i) => <li key={i} className={w.severity === "error" ? "text-red-700" : "text-amber-800"}>• {w.message}</li>)}
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1 pr-2">#</th>
              <th className="pr-2">Room</th>
              <th className="pr-2">Bracket</th>
              {data.sides.map((s) => <th key={s} className="pr-2">{data.sideLabels[s] ?? s}</th>)}
              <th className="pr-2">Judges</th>
              <th>Warnings</th>
            </tr>
          </thead>
          <tbody>
            {debates.map((d, di) => {
              const ws = warnings.filter((w) => w.debateIndex === di);
              return (
                <tr key={di} className={cx("border-t align-top", ws.some((w) => w.severity === "error") && "bg-red-50")}>
                  <td className="py-2 pr-2 text-slate-400">{di + 1}</td>
                  <td className="pr-2">
                    {editable ? (
                      <select value={d.roomId ?? ""} className="rounded border px-1 py-0.5"
                        onChange={(e) => {
                          const next = clone();
                          const other = next.findIndex((x) => x.roomId === e.target.value);
                          if (other >= 0) next[other].roomId = d.roomId;
                          next[di].roomId = e.target.value || null;
                          commit(next);
                        }}>
                        <option value="">—</option>
                        {data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    ) : data.rooms.find((r) => r.id === d.roomId)?.name ?? "—"}
                  </td>
                  <td className="pr-2 tabular-nums text-slate-500">{d.bracket}</td>
                  {d.teams.map((t, ti) => {
                    const s: Sel = { kind: "team", d: di, i: ti };
                    const info = data.teams[t.teamId];
                    return (
                      <td key={ti} className="pr-2">
                        <span {...dragProps(s)} onClick={() => click(s)}
                          className={cx("inline-block rounded border px-2 py-1", editable && "cursor-grab", isSel(s) ? "border-blue-700 bg-blue-50" : "bg-white")}>
                          {info?.name ?? "?"} <span className="text-xs text-slate-400">{info?.institution}</span>
                        </span>
                      </td>
                    );
                  })}
                  <td className="pr-2" {...dropZone(di)}>
                    <div className="flex min-h-8 flex-wrap gap-1">
                      {d.adjudicators.map((a) => {
                        const s: Sel = { kind: "judge", d: di, id: a.adjudicatorId };
                        const j = data.judges[a.adjudicatorId];
                        return (
                          <span key={a.adjudicatorId} {...dragProps(s)} onClick={() => click(s)}
                            className={cx("inline-flex items-center gap-1 rounded border px-2 py-1", editable && "cursor-grab",
                              isSel(s) ? "border-blue-700 bg-blue-50" : a.role === "chair" ? "border-slate-400 bg-slate-100 font-medium" : "bg-white")}>
                            {j?.name ?? "?"} <span className="text-xs text-slate-400">{j?.rating.toFixed(1)}</span>
                            {editable ? (
                              <select value={a.role} onClick={(e) => e.stopPropagation()} className="ml-1 rounded border text-xs"
                                onChange={(e) => {
                                  const next = clone();
                                  next[di].adjudicators.find((x) => x.adjudicatorId === a.adjudicatorId)!.role = e.target.value as AdjRole;
                                  commit(next);
                                }}>
                                <option value="chair">chair</option>
                                <option value="panellist">panel</option>
                                <option value="trainee">trainee</option>
                              </select>
                            ) : a.role !== "chair" && <span className="text-xs text-slate-500">{a.role === "trainee" ? "(t)" : ""}</span>}
                          </span>
                        );
                      })}
                      {editable && sel?.kind === "judge" && sel.d !== di && (
                        <button onClick={() => moveJudgeTo(sel, di)} className="rounded border border-dashed px-2 py-1 text-xs text-blue-700">move here</button>
                      )}
                    </div>
                  </td>
                  <td className="text-xs">
                    {ws.map((w, i) => <div key={i} className={w.severity === "error" ? "text-red-700" : "text-amber-800"}>{w.message}</div>)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editable && (
        <div {...dropZone("standby")} className="rounded-lg border border-dashed p-3">
          <p className="mb-2 text-sm font-medium">Unallocated judges ({standby.length})</p>
          <div className="flex flex-wrap gap-1">
            {standby.map((id) => {
              const s: Sel = { kind: "judge", d: "standby", id };
              const j = data.judges[id];
              return (
                <span key={id} {...dragProps(s)} onClick={() => click(s)}
                  className={cx("cursor-grab rounded border px-2 py-1 text-sm", isSel(s) ? "border-blue-700 bg-blue-50" : "bg-white")}>
                  {j?.name} <span className="text-xs text-slate-400">{j?.rating.toFixed(1)} {j?.institution}</span>
                </span>
              );
            })}
            {sel?.kind === "judge" && sel.d !== "standby" && (
              <button onClick={() => moveJudgeTo(sel, "standby")} className="rounded border border-dashed px-2 py-1 text-xs text-blue-700">remove from room</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
