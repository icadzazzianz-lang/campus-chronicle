import { requireTournament } from "@/lib/services/auth";
import { Card } from "@/components/ui";
import { ActionButton } from "@/components/ActionButton";
import { SettingsForm } from "./SettingsForm";
import { MembersForm, DangerZone } from "./Members";
import { revealSilentAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function Settings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTournament(slug);
  const director = ctx.role === "tab_director";
  const { data: members } = await ctx.supabase.from("tournament_members").select("user_id, role").eq("tournament_id", ctx.tournament.id);
  const { data: silent } = await ctx.supabase.from("rounds").select("name").eq("tournament_id", ctx.tournament.id).eq("is_silent", true).is("results_revealed_at", null);
  return (
    <div className="space-y-6">
      <Card title="Tournament rules">
        <SettingsForm slug={slug} format={ctx.format.id} config={ctx.config} disabled={!director} hasReply={ctx.format.hasReply} />
      </Card>
      <Card title="Silent rounds">
        {silent?.length ? (
          <div className="space-y-2">
            <p className="text-sm">Hidden from the public: {silent.map((r) => r.name).join(", ")}.</p>
            {director && <ActionButton label="Reveal silent round results" confirm="Make the results of all silent rounds public?" run={revealSilentAction.bind(null, slug)} />}
          </div>
        ) : <p className="text-sm text-slate-600">No hidden results.</p>}
      </Card>
      <Card title="Tab room team">
        <p className="mb-2 text-sm text-slate-600">{members?.length ?? 0} member(s). Tab assistants can enter and correct ballots but cannot change the draw, rules or round status.</p>
        {director && <MembersForm slug={slug} />}
      </Card>
      {director && <Card title="Danger zone"><DangerZone slug={slug} name={ctx.tournament.name} /></Card>}
    </div>
  );
}
