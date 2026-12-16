import { getPublicState } from "@/lib/services/public-cache";
import { teamTab } from "@/lib/services/tables";
import { FilterTable } from "@/components/FilterTable";

export const metadata = { title: "Standings" };

export default async function Standings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const hidden = s.rounds.filter((r) => r.stage === "prelim" && r.is_silent && r.status !== "confirmed");
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Team standings</h1>
      {hidden.length > 0 && <p className="text-sm text-slate-600">Results of {hidden.map((r) => r.name).join(", ")} are hidden until the break is announced.</p>}
      <FilterTable table={teamTab(s)} placeholder="Search team or institution…" />
    </div>
  );
}
