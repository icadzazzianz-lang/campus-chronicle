import Link from "next/link";
import { getPublicState } from "@/lib/services/public-cache";
import { Card } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";

export default async function PublicHome({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const rounds = [...s.rounds].sort((a, b) => b.seq - a.seq);
  const latest = rounds[0];
  const motion = latest && s.motions.filter((m) => m.round_id === latest.id);
  const champion = s.rounds.find((r) => r.stage === "elim" && r.status === "confirmed" && s.debates.filter((d) => d.round_id === r.id).length === 1 && r.seq === Math.max(...s.rounds.map((x) => x.seq)));
  const winner = champion && s.teamResults.find((x) => x.round_id === champion.id && x.win);
  const teamName = new Map(s.teams.map((t) => [t.id, t.name]));
  return (
    <div className="space-y-6">
      <AutoRefresh seconds={60} />
      {winner && <Card><p className="text-center text-lg">🏆 Champion: <strong>{teamName.get(winner.team_id)}</strong></p></Card>}
      {latest ? (
        <Card title={`Now: ${latest.name}`}>
          {motion && motion.length > 0 ? motion.map((m) => <p key={m.id} className="text-lg font-medium">{m.text}</p>) : <p className="text-slate-600">Motion not released yet.</p>}
          <p className="mt-3"><Link href={`/t/${slug}/draw`} className="text-blue-700 underline">See the draw — find your room →</Link></p>
        </Card>
      ) : (
        <Card><p className="text-slate-600">The draw for the first round has not been released yet. Check back soon.</p></Card>
      )}
      <Card title="Rounds">
        <ul className="divide-y text-sm">
          {rounds.map((r) => (
            <li key={r.id} className="flex items-center justify-between py-2">
              <Link href={`/t/${slug}/draw/${r.seq}`} className="text-blue-700 underline">{r.name}</Link>
              <span className="text-slate-500">{r.is_silent && r.status === "confirmed" ? "silent" : r.status === "confirmed" ? "results in" : "in progress"}</span>
            </li>
          ))}
          {rounds.length === 0 && <li className="py-2 text-slate-500">No rounds yet.</li>}
        </ul>
      </Card>
      <p className="text-sm text-slate-500">{s.teams.length} teams · {s.format.name}</p>
    </div>
  );
}
