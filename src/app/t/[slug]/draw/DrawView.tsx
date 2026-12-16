import Link from "next/link";
import { debatesOf, type TournamentState } from "@/lib/services/state";
import { drawTable } from "@/lib/services/tables";
import { FilterTable } from "@/components/FilterTable";
import { AutoRefresh } from "@/components/AutoRefresh";

export function DrawView({ s, roundId, slug }: { s: TournamentState; roundId: string; slug: string }) {
  const round = s.rounds.find((r) => r.id === roundId)!;
  const table = drawTable(s, roundId);
  // Add the result column once results are public.
  const results = s.teamResults.filter((x) => x.round_id === roundId);
  if (results.length) {
    const name = new Map(s.teams.map((t) => [t.id, t.name]));
    const byDebate = new Map<string, string>();
    for (const d of s.debates.filter((x) => x.round_id === roundId)) {
      const rs = results.filter((x) => x.debate_id === d.id);
      if (!rs.length) continue;
      const text = s.format.resultType === "ranks"
        ? [...rs].sort((a, b) => b.points - a.points).map((x) => `${name.get(x.team_id)} ${x.points}`).join(", ")
        : `${name.get(rs.find((x) => x.win)?.team_id ?? "") ?? "?"} won`;
      byDebate.set(d.id, text);
    }
    const ds = debatesOf(s, roundId);
    table.headers.push("Result");
    table.rows.forEach((r, i) => r.push(byDebate.get(ds[i]?.id) ?? ""));
  }
  const motions = s.motions.filter((m) => m.round_id === roundId);
  const rounds = [...s.rounds].sort((a, b) => a.seq - b.seq);
  return (
    <div className="space-y-4">
      {round.status !== "confirmed" && <AutoRefresh seconds={30} />}
      <div className="flex flex-wrap gap-2 text-sm">
        {rounds.map((r) => (
          <Link key={r.id} href={`/t/${slug}/draw/${r.seq}`} className={`rounded border px-2 py-1 ${r.id === roundId ? "bg-slate-900 text-white" : "bg-white"}`}>{r.abbreviation}</Link>
        ))}
      </div>
      <h1 className="text-xl font-semibold">{round.name}</h1>
      {motions.length ? motions.map((m) => (
        <div key={m.id} className="rounded-lg border bg-white p-4">
          {m.info_slide && <p className="mb-2 whitespace-pre-wrap text-sm text-slate-600">{m.info_slide}</p>}
          <p className="text-lg font-medium">{m.text}</p>
        </div>
      )) : <p className="text-sm text-slate-600">Motion not released yet.</p>}
      <FilterTable table={table} />
    </div>
  );
}
