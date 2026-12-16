import Link from "next/link";
import { requireTournament } from "@/lib/services/auth";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Dashboard({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { supabase, tournament, config } = await requireTournament(slug);
  const count = async (table: string) =>
    (await supabase.from(table).select("id", { count: "exact", head: true }).eq("tournament_id", tournament.id)).count ?? 0;
  const [institutions, teams, adjudicators, rooms, conflicts] = await Promise.all(
    ["institutions", "teams", "adjudicators", "rooms", "conflicts"].map(count),
  );
  const stats = { Institutions: institutions, Teams: teams, Judges: adjudicators, Rooms: rooms, Conflicts: conflicts };
  const needed = Math.ceil(teams / 2);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {Object.entries(stats).map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-white p-4">
            <div className="text-2xl font-semibold tabular-nums">{v}</div>
            <div className="text-sm text-slate-500">{k}</div>
          </div>
        ))}
      </div>
      <Card title="Setup checklist">
        <ul className="list-inside list-disc space-y-1 text-sm">
          <li>{teams > 0 ? "✓" : "○"} Import teams and speakers (<Link className="text-blue-700 underline" href={`/admin/t/${slug}/import`}>Import</Link>)</li>
          <li>{teams > 0 && teams % 2 === 0 ? "✓" : "○"} Even number of teams {teams % 2 === 1 && <b className="text-amber-700">— add a swing team</b>}</li>
          <li>{rooms >= needed && needed > 0 ? "✓" : "○"} At least {needed || "one"} rooms</li>
          <li>{adjudicators >= needed && needed > 0 ? "✓" : "○"} At least {needed || "one"} judges (one chair per room)</li>
        </ul>
        <p className="mt-3 text-xs text-slate-500">
          {config.prelimRounds} prelims · speaker scores {config.speakerScore.min}–{config.speakerScore.max} · reply {config.replyScore.min}–{config.replyScore.max} · break {config.breakSize}
        </p>
      </Card>
    </div>
  );
}
