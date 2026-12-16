import Link from "next/link";
import { requireTournament } from "@/lib/services/auth";
import { loadState } from "@/lib/services/state";
import { Card } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Rounds" };

export default async function Rounds({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  return (
    <Card title="Rounds">
      {s.rounds.length === 0 && <p className="text-sm text-slate-500">No rounds yet. Generate Round 1 from the dashboard.</p>}
      <ul className="divide-y">
        {s.rounds.map((r) => (
          <li key={r.id} className="flex items-center justify-between py-2">
            <Link href={`/admin/t/${slug}/rounds/${r.seq}`} className="font-medium text-blue-700 hover:underline">{r.name}</Link>
            <span className="flex items-center gap-2 text-sm">
              {r.is_silent && <span className="rounded bg-slate-800 px-1.5 text-xs text-white">silent</span>}
              <StatusBadge status={r.status} />
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
