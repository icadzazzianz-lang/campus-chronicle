import Link from "next/link";
import { requireTournament } from "@/lib/services/auth";
import { loadState, debatesOf } from "@/lib/services/state";
import { breakTable } from "@/lib/services/tables";
import { elimHistory } from "@/lib/services/draw";
import { planElimRound } from "@/lib/engine/elim/bracket";
import { DataTable } from "@/components/DataTable";
import { ActionButton } from "@/components/ActionButton";
import { StatusBadge } from "@/components/StatusBadge";
import { Card } from "@/components/ui";
import { generateBreakAction, nextElimAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Break" };

export default async function BreakPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  const prelims = s.rounds.filter((r) => r.stage === "prelim");
  const prelimsDone = prelims.length >= s.config.prelimRounds && prelims.every((r) => r.status === "confirmed");
  const elims = s.rounds.filter((r) => r.stage === "elim");
  const breakEntries = s.breakEntries.filter((b) => b.category === "open").map((b) => ({ teamId: b.team_id, seed: b.rank }));
  const team = new Map(s.teams.map((t) => [t.id, t.name]));
  let plan: ReturnType<typeof planElimRound> | null = null;
  let planError: string | null = null;
  try {
    const { results, pendingRound } = elimHistory(s);
    if (breakEntries.length && !pendingRound) plan = planElimRound(s.format, breakEntries, results, s.config.elims.higherSeedSide);
  } catch (e) {
    planError = (e as Error).message;
  }
  const director = ctx.role === "tab_director";

  return (
    <div className="space-y-6">
      <Card title={`Break (top ${s.config.breakSize})`}
        actions={breakEntries.length > 0 && <span className="flex gap-3 text-sm"><a className="text-blue-700 underline" href={`/admin/t/${slug}/export/break?format=csv`}>CSV</a><a className="text-blue-700 underline" href={`/admin/t/${slug}/export/break?format=pdf`}>PDF</a></span>}>
        {!prelimsDone && <p className="text-sm text-slate-600">Available once all {s.config.prelimRounds} preliminary rounds are confirmed.</p>}
        {prelimsDone && director && elims.length === 0 && (
          <div className="mb-4"><ActionButton label={breakEntries.length ? "Regenerate break" : "Generate break"} run={generateBreakAction.bind(null, slug)} /></div>
        )}
        {breakEntries.length > 0 && <DataTable table={breakTable(s)} />}
      </Card>

      {breakEntries.length > 0 && (
        <Card title="Elimination rounds">
          {planError && <p className="text-sm text-red-700">{planError}</p>}
          <ul className="mb-4 divide-y">
            {elims.map((r) => (
              <li key={r.id} className="py-2">
                <div className="flex items-center justify-between">
                  <Link href={`/admin/t/${slug}/rounds/${r.seq}`} className="font-medium text-blue-700 hover:underline">{r.name}</Link>
                  <StatusBadge status={r.status} />
                </div>
                <ul className="mt-1 text-sm text-slate-600">
                  {debatesOf(s, r.id).map((d) => {
                    const res = s.teamResults.filter((x) => x.debate_id === d.id);
                    return (
                      <li key={d.id}>
                        {d.teams.map((t) => {
                          const won = res.find((x) => x.team_id === t.team_id)?.win;
                          return <span key={t.id} className={won ? "mr-3 font-semibold text-slate-900" : "mr-3"}>{team.get(t.team_id)}{won ? " ✓" : ""}</span>;
                        })}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
          {plan?.done ? (
            <p className="text-lg font-semibold">🏆 Champion: {team.get(plan.champion ?? "")}</p>
          ) : plan && director ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">Next: <b>{plan.name}</b>{plan.byes.length > 0 && ` — byes for ${plan.byes.map((b) => `${team.get(b.teamId)} (#${b.seed})`).join(", ")}`}</p>
              <ActionButton label={`Create ${plan.name} draw`} run={nextElimAction.bind(null, slug)} />
            </div>
          ) : (
            <p className="text-sm text-slate-600">Finish the current elimination round to continue.</p>
          )}
        </Card>
      )}
    </div>
  );
}
