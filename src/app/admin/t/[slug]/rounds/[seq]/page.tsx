import { notFound } from "next/navigation";
import { requireTournament } from "@/lib/services/auth";
import { debatesOf, loadState } from "@/lib/services/state";
import { evaluateDebate } from "@/lib/services/results";
import { checkDraw, stateDrawToEngine } from "@/lib/services/draw";
import { ballotToScores } from "@/lib/services/results";
import { Card } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ActionButton } from "@/components/ActionButton";
import { RoundActions } from "../../RoundActions";
import { regenerateDrawAction, recomputeAction } from "../../actions";
import { DrawEditor, type EditorData } from "./DrawEditor";
import { MotionForm } from "./MotionForm";
import { BallotsPanel, type BallotsPanelDebate } from "./BallotsPanel";

export const dynamic = "force-dynamic";

export default async function RoundPage({ params }: { params: Promise<{ slug: string; seq: string }> }) {
  const { slug, seq } = await params;
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  const round = s.rounds.find((r) => r.seq === Number(seq));
  if (!round) notFound();
  const isDirector = ctx.role === "tab_director";
  const debates = stateDrawToEngine(s, round.id);
  const warnings = checkDraw(s, round, debates);
  const motion = s.motions.find((m) => m.round_id === round.id);
  const used = new Set(debates.flatMap((d) => d.adjudicators.map((a) => a.adjudicatorId)));

  const editor: EditorData = {
    sides: [...s.format.sides],
    sideLabels: s.format.sideLabels as Record<string, string>,
    teams: Object.fromEntries(s.teams.map((t) => [t.id, { name: t.name, institution: s.institutions.find((i) => i.id === t.institution_id)?.code ?? "" }])),
    judges: Object.fromEntries(s.adjudicators.map((a) => [a.id, { name: a.name, rating: a.rating, institution: s.institutions.find((i) => i.id === a.institution_id)?.code ?? "" }])),
    rooms: s.rooms.filter((r) => r.active).sort((a, b) => b.priority - a.priority).map((r) => ({ id: r.id, name: r.name })),
    standby: s.adjudicators.filter((a) => a.active && !used.has(a.id)).sort((a, b) => b.rating - a.rating).map((a) => a.id),
  };

  const team = new Map(s.teams.map((t) => [t.id, t]));
  const adjName = new Map(s.adjudicators.map((a) => [a.id, a.name]));
  const roomName = new Map(s.rooms.map((r) => [r.id, r.name]));
  const panel: BallotsPanelDebate[] = debatesOf(s, round.id).map((d) => {
    const o = evaluateDebate(s, d, round);
    return {
      id: d.id,
      room: roomName.get(d.room_id ?? "") ?? `#${d.room_rank}`,
      status: o.status,
      issues: o.issues,
      received: o.received,
      expected: o.expected,
      teams: s.format.sides.flatMap((side) => d.teams.filter((t) => t.side === side).map((t) => {
        const tm = team.get(t.team_id)!;
        return {
          side,
          sideLabel: s.format.sideLabels[side] ?? side,
          teamId: tm.id,
          name: tm.name,
          speakers: [...tm.speakers].sort((a, b) => a.order_hint - b.order_hint).map((sp) => ({ id: sp.id, name: sp.name })),
          result: o.result?.teams.find((x) => x.teamId === tm.id) ?? null,
        };
      })),
      judges: d.adjudicators.map((a) => ({ id: a.adjudicator_id, name: adjName.get(a.adjudicator_id) ?? "?", role: a.role })),
      ballots: s.ballots.filter((b) => b.debate_id === d.id && b.status === "active").map((b) => ({
        id: b.id,
        adjudicatorId: b.adjudicator_id,
        judge: b.adjudicator_id ? adjName.get(b.adjudicator_id) ?? "?" : "Tab room (overrides judges)",
        version: b.version,
        winnerSide: b.winner_side,
        ranks: b.ranks,
        feedback: b.feedback,
        submittedAt: b.submitted_at,
        scores: ballotToScores(b),
      })),
    };
  });

  return (
    <div className="space-y-6">
      <Card title={<span className="flex items-center gap-3">{round.name} <StatusBadge status={round.status} />{round.is_silent && <span className="rounded bg-slate-800 px-1.5 text-xs text-white">silent</span>}</span>}
        actions={<LiveRefresh roundId={round.id} />}>
        <div className="flex flex-wrap gap-2">
          {isDirector && <RoundActions slug={slug} roundId={round.id} status={round.status} />}
          {isDirector && round.status === "draft" && round.stage === "prelim" && (
            <ActionButton label="Regenerate draw" variant="secondary" confirm="Replace the current draft with a new draw?" run={regenerateDrawAction.bind(null, slug, round.id)} />
          )}
          {round.status !== "draft" && round.status !== "confirmed" && (
            <ActionButton label="Recalculate results" variant="secondary" run={recomputeAction.bind(null, slug, round.id)} />
          )}
        </div>
      </Card>

      <Card title="Motion">
        <MotionForm slug={slug} roundId={round.id} text={motion?.text ?? ""} infoSlide={motion?.info_slide ?? ""} disabled={!isDirector || round.status === "confirmed"} />
      </Card>

      <Card title="Draw">
        <DrawEditor slug={slug} roundId={round.id} editable={isDirector && round.status === "draft"} initial={debates} initialWarnings={warnings} data={editor} />
      </Card>

      {round.status !== "draft" && (
        <Card title="Ballots">
          <BallotsPanel slug={slug} debates={panel} resultType={s.format.resultType}
            resultOnly={round.stage === "elim" && !s.config.elims.recordSpeakerScores}
            rules={{ speakerScore: s.config.speakerScore, replyScore: s.config.replyScore, allowLowPointWins: s.config.allowLowPointWins }}
            format={s.tournament.format} locked={round.status === "confirmed"} canDiscard={isDirector} />
        </Card>
      )}
    </div>
  );
}
