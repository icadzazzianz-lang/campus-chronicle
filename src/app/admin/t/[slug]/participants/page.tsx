import { requireTournament } from "@/lib/services/auth";
import { Card } from "@/components/ui";
import type { AdjudicatorRow, ConflictRow, InstitutionRow, RoomRow, SpeakerRow, TeamRow } from "@/lib/db/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Participants" };

export default async function Participants({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { supabase, tournament, role } = await requireTournament(slug);
  const t = tournament.id;
  const [inst, teams, adjs, rooms, conflicts] = await Promise.all([
    supabase.from("institutions").select("*").eq("tournament_id", t).order("name").returns<InstitutionRow[]>(),
    supabase.from("teams").select("*, speakers(*)").eq("tournament_id", t).order("name").returns<(TeamRow & { speakers: SpeakerRow[] })[]>(),
    supabase.from("adjudicators").select("*").eq("tournament_id", t).order("rating", { ascending: false }).returns<AdjudicatorRow[]>(),
    supabase.from("rooms").select("*").eq("tournament_id", t).order("priority", { ascending: false }).returns<RoomRow[]>(),
    supabase.from("conflicts").select("*").eq("tournament_id", t).returns<ConflictRow[]>(),
  ]);
  const instName = new Map((inst.data ?? []).map((i) => [i.id, i.code]));
  const teamName = new Map((teams.data ?? []).map((x) => [x.id, x.name]));
  const adjName = new Map((adjs.data ?? []).map((x) => [x.id, x.name]));
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  const th = "px-3 py-2 text-left font-medium";
  const td = "px-3 py-2 align-top";

  return (
    <div className="space-y-6">
      <Card title={`Teams (${teams.data?.length ?? 0})`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50"><tr><th className={th}>Team</th><th className={th}>Institution</th><th className={th}>Speakers</th><th className={th}>Seed</th></tr></thead>
          <tbody>
            {teams.data?.map((x) => (
              <tr key={x.id} className="border-t">
                <td className={td}>{x.name}{x.is_swing && <span className="ml-2 rounded bg-amber-100 px-1 text-xs">swing</span>}</td>
                <td className={td}>{x.institution_id ? instName.get(x.institution_id) : "—"}</td>
                <td className={td}>{x.speakers.sort((a, b) => a.order_hint - b.order_hint).map((s) => s.name).join(", ")}</td>
                <td className={td}>{x.seed ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title={`Judges (${adjs.data?.length ?? 0})`}>
        <table className="w-full text-sm">
          <thead className="bg-slate-50"><tr><th className={th}>Name</th><th className={th}>Institution</th><th className={th}>Rating</th>{role === "tab_director" && <th className={th}>Private ballot link</th>}</tr></thead>
          <tbody>
            {adjs.data?.map((a) => (
              <tr key={a.id} className="border-t">
                <td className={td}>{a.name}{a.is_independent && <span className="ml-2 rounded bg-slate-100 px-1 text-xs">independent</span>}</td>
                <td className={td}>{a.institution_id ? instName.get(a.institution_id) : "—"}</td>
                <td className={td + " tabular-nums"}>{Number(a.rating).toFixed(1)}</td>
                {role === "tab_director" && <td className={td}><code className="break-all text-xs">{site}/j/{a.access_token}</code></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title={`Rooms (${rooms.data?.length ?? 0})`}>
          <ul className="text-sm">{rooms.data?.map((r) => <li key={r.id} className="flex justify-between border-t py-1 first:border-0"><span>{r.name}</span><span className="text-slate-500">priority {r.priority}</span></li>)}</ul>
        </Card>
        <Card title={`Conflicts (${conflicts.data?.length ?? 0})`}>
          <ul className="text-sm">
            {conflicts.data?.map((c) => (
              <li key={c.id} className="border-t py-1 first:border-0">
                {adjName.get(c.adjudicator_id)} ✕{" "}
                {c.team_id ? teamName.get(c.team_id) : c.institution_id ? instName.get(c.institution_id) : adjName.get(c.other_adjudicator_id!)}
                {c.note && <span className="text-slate-500"> — {c.note}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Judges are also automatically conflicted with their own institution.</p>
        </Card>
      </div>
    </div>
  );
}
