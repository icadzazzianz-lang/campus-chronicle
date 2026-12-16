import { getPublicState } from "@/lib/services/public-cache";
import { breakTable } from "@/lib/services/tables";
import { DataTable } from "@/components/DataTable";

export const metadata = { title: "Break" };

export default async function Break({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const name = new Map(s.teams.map((t) => [t.id, t.name]));
  const elims = s.rounds.filter((r) => r.stage === "elim").sort((a, b) => a.seq - b.seq);
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h1 className="text-xl font-semibold">Breaking teams</h1>
        <DataTable table={breakTable(s)} />
      </section>
      {elims.map((r) => (
        <section key={r.id} className="space-y-2">
          <h2 className="text-lg font-semibold">{r.name}</h2>
          <ul className="divide-y rounded-lg border bg-white text-sm">
            {s.debates.filter((d) => d.round_id === r.id).sort((a, b) => a.room_rank - b.room_rank).map((d) => {
              const res = s.teamResults.filter((x) => x.debate_id === d.id);
              return (
                <li key={d.id} className="flex flex-wrap gap-x-3 px-3 py-2">
                  {d.teams.map((t) => {
                    const won = res.find((x) => x.team_id === t.team_id)?.win;
                    return <span key={t.id} className={won ? "font-semibold text-green-700" : res.length ? "text-slate-500" : ""}>{name.get(t.team_id)}{won ? " ✓" : ""}</span>;
                  })}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
