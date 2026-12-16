import Link from "next/link";
import { requireTournament } from "@/lib/services/auth";
import { loadState, debatesOf } from "@/lib/services/state";
import { evaluateDebate } from "@/lib/services/results";
import { Card } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ActionButton } from "@/components/ActionButton";
import { RoundActions } from "./RoundActions";
import { startTournamentAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function Dashboard({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  const round = [...s.rounds].sort((a, b) => b.seq - a.seq)[0];
  const activeTeams = s.teams.filter((t) => t.active).length;
  const perRoom = s.format.sides.length;
  const needed = Math.ceil(activeTeams / perRoom);
  const checklist = [
    { ok: activeTeams > 0, text: `${activeTeams} active teams imported` },
    { ok: activeTeams > 0 && activeTeams % perRoom === 0, text: activeTeams % perRoom === 0 ? `Team count divides into rooms of ${perRoom}` : `Add ${perRoom - (activeTeams % perRoom)} swing team(s) so teams divide into rooms of ${perRoom}` },
    { ok: s.rooms.filter((r) => r.active).length >= needed && needed > 0, text: `${s.rooms.filter((r) => r.active).length} rooms (need ${needed})` },
    { ok: s.adjudicators.filter((a) => a.active).length >= needed && needed > 0, text: `${s.adjudicators.filter((a) => a.active).length} judges (need at least ${needed}; ${needed * 3} for panels of 3)` },
  ];

  if (!round) {
    return (
      <div className="space-y-6">
        <Card title="Get started">
          <ul className="space-y-1 text-sm">
            {checklist.map((c, i) => <li key={i}>{c.ok ? "✅" : "⬜"} {c.text}</li>)}
          </ul>
          <p className="mt-3 text-sm text-slate-600">
            Import participants on the <Link className="text-blue-700 underline" href={`/admin/t/${slug}/import`}>Import</Link> page and
            check the <Link className="text-blue-700 underline" href={`/admin/t/${slug}/settings`}>Settings</Link>, then create the first draw.
          </p>
          {ctx.role === "tab_director" && (
            <div className="mt-4">
              <ActionButton label="Generate Round 1 draw" pendingLabel="Generating…" run={startTournamentAction.bind(null, slug)} />
            </div>
          )}
        </Card>
      </div>
    );
  }

  const outcomes = debatesOf(s, round.id).map((d) => ({ d, o: evaluateDebate(s, d, round) }));
  const counts = outcomes.reduce<Record<string, number>>((acc, { o }) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {});
  const team = new Map(s.teams.map((t) => [t.id, t.name]));
  const adj = new Map(s.adjudicators.map((a) => [a.id, a.name]));
  const room = new Map(s.rooms.map((r) => [r.id, r.name]));

  return (
    <div className="space-y-6">
      <Card
        title={<span className="flex items-center gap-3">{round.name} <StatusBadge status={round.status} /></span>}
        actions={<LiveRefresh roundId={round.id} />}
      >
        <div className="flex flex-wrap items-start gap-3">
          {ctx.role === "tab_director" && <RoundActions slug={slug} roundId={round.id} status={round.status} />}
          <Link href={`/admin/t/${slug}/rounds/${round.seq}`} className="self-center text-sm text-blue-700 underline">Open round (draw, motion, ballots)</Link>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          {["pending", "partial", "submitted", "conflict", "confirmed"].filter((k) => counts[k]).map((k) => (
            <span key={k} className="flex items-center gap-1"><StatusBadge status={k} /> {counts[k]}</span>
          ))}
        </div>
      </Card>

      <Card title="Ballot status by room">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500">
              <tr><th className="py-1 pr-3">Room</th><th className="pr-3">Teams</th><th className="pr-3">Chair</th><th className="pr-3">Ballots</th><th className="pr-3">Status</th><th>Notes</th></tr>
            </thead>
            <tbody>
              {outcomes.map(({ d, o }) => (
                <tr key={d.id} className={o.status === "conflict" ? "border-t bg-red-50" : "border-t"}>
                  <td className="py-2 pr-3 whitespace-nowrap">{room.get(d.room_id ?? "") ?? `#${d.room_rank}`}</td>
                  <td className="pr-3">{s.format.sides.map((side) => team.get(d.teams.find((t) => t.side === side)?.team_id ?? "")).join(" vs ")}</td>
                  <td className="pr-3">{adj.get(d.adjudicators.find((a) => a.role === "chair")?.adjudicator_id ?? "") ?? "—"}</td>
                  <td className="pr-3 tabular-nums">{o.received}/{o.expected}</td>
                  <td className="pr-3"><StatusBadge status={o.status} /></td>
                  <td className="text-xs text-red-800">{o.issues.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
