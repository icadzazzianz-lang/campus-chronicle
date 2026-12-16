import { requireTournament } from "@/lib/services/auth";
import { loadState } from "@/lib/services/state";
import { teamTab, speakerTab } from "@/lib/services/tables";
import { DataTable } from "@/components/DataTable";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Results" };

export default async function Results({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  const exp = (kind: string, f: string) => `/admin/t/${slug}/export/${kind}?format=${f}`;
  const links = (kind: string) => (
    <span className="flex gap-3 text-sm">
      <a className="text-blue-700 underline" href={exp(kind, "csv")}>CSV</a>
      <a className="text-blue-700 underline" href={exp(kind, "pdf")}>PDF</a>
    </span>
  );
  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">Confirmed preliminary rounds only (including silent rounds — this is the tab room view).</p>
      <Card title="Team standings" actions={links("teams")}><DataTable table={teamTab(s)} /></Card>
      <Card title="Speaker tab" actions={links("speakers")}><DataTable table={speakerTab(s)} /></Card>
      {s.format.hasReply && <Card title="Reply speaker tab" actions={links("replies")}><DataTable table={speakerTab(s, true)} /></Card>}
    </div>
  );
}
