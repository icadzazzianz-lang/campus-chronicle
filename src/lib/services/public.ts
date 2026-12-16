/**
 * Public, read-only state built only from the public_* views, so silent
 * rounds, draft draws, unreleased motions and judge tokens never leak.
 * Shape-compatible with TournamentState so the same tables can be reused.
 */
import type { Db, TournamentState, DebateFull } from "./state";
import { parseTournamentConfig } from "@/lib/engine/config";
import { getFormat, type FormatId, type Side } from "@/lib/engine/formats";
import type { RoundRow } from "@/lib/db/types";

interface PublicDrawRow {
  debate_id: string;
  round_id: string;
  room_rank: number;
  room_name: string | null;
  teams: { side: Side; team_id: string; team: string }[] | null;
  adjudicators: { role: "chair" | "panellist" | "trainee"; name: string }[] | null;
}

export async function loadPublicState(db: Db, slug: string): Promise<TournamentState | null> {
  const { data: t } = await db.from("public_tournaments").select("*").eq("slug", slug).maybeSingle();
  if (!t) return null;
  const id = t.id as string;
  const q = async <T,>(p: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
    const { data, error } = await p;
    if (error) throw new Error(error.message);
    return data ?? [];
  };
  const [teams, speakers, rounds, motions, draw, teamResults, speakerResults, breakRows] = await Promise.all([
    q<{ id: string; name: string; code: string | null; institution: string | null; institution_code: string | null }>(db.from("public_teams").select("*").eq("tournament_id", id)),
    q<{ id: string; team_id: string; name: string }>(db.from("public_speakers").select("*").eq("tournament_id", id)),
    q<RoundRow & { results_public: boolean }>(db.from("public_rounds").select("*").eq("tournament_id", id).order("seq")),
    q<{ id: string; round_id: string; seq: number; text: string; info_slide: string | null }>(db.from("public_motions").select("*").eq("tournament_id", id)),
    q<PublicDrawRow>(db.from("public_draw").select("*").eq("tournament_id", id)),
    q<{ debate_id: string; round_id: string; team_id: string; side: Side; points: number; win: boolean; speaker_total: number | null; margin: number | null }>(db.from("public_team_results").select("*").eq("tournament_id", id)),
    q<{ round_id: string; speaker_id: string; team_id: string; position: number; is_reply: boolean; score: number; counts_for_tab: boolean }>(db.from("public_speaker_results").select("*").eq("tournament_id", id)),
    q<{ category: string; rank: number; remark: string | null; team_id: string }>(db.from("public_break").select("*").eq("tournament_id", id)),
  ]);

  const format = getFormat(t.format as FormatId);
  // Rooms and judges exist only as names in the draw view; give them synthetic ids.
  const roomNames = [...new Set(draw.map((d) => d.room_name).filter((x): x is string => !!x))];
  const roomId = (name: string | null) => (name ? `room:${name}` : null);
  const judgeNames = [...new Set(draw.flatMap((d) => (d.adjudicators ?? []).map((a) => a.name)))];
  const institutions = [...new Map(teams.filter((x) => x.institution_code).map((x) => [x.institution_code!, { name: x.institution!, code: x.institution_code! }])).values()];

  const debates: DebateFull[] = draw.map((d) => ({
    id: d.debate_id, round_id: d.round_id, room_id: roomId(d.room_name), bracket: null, room_rank: d.room_rank,
    status: "pending", elim_slot: null, created_at: "",
    teams: (d.teams ?? []).map((x, i) => ({ id: `${d.debate_id}:${i}`, debate_id: d.debate_id, round_id: d.round_id, team_id: x.team_id, side: x.side })),
    adjudicators: (d.adjudicators ?? []).map((a, i) => ({ id: `${d.debate_id}:a${i}`, debate_id: d.debate_id, round_id: d.round_id, adjudicator_id: `adj:${a.name}`, role: a.role })),
  }));

  // Treat rounds whose results are hidden as unconfirmed so standings skip them.
  const shownRounds = rounds.map((r) => ({ ...r, status: (r.results_public ? "confirmed" : r.status === "confirmed" ? "ballots_in" : r.status) as RoundRow["status"] }));

  return {
    tournament: { id, slug: t.slug, name: t.name, format: t.format, config: t.config, current_round_id: null, created_at: "", updated_at: "" },
    config: parseTournamentConfig(t.format as FormatId, t.config ?? {}),
    format,
    institutions: institutions.map((i) => ({ id: `inst:${i.code}`, tournament_id: id, name: i.name, code: i.code, created_at: "" })),
    teams: teams.map((x) => ({
      id: x.id, tournament_id: id, institution_id: x.institution_code ? `inst:${x.institution_code}` : null, name: x.name, code: x.code,
      seed: null, is_swing: false, active: true, created_at: "",
      speakers: speakers.filter((sp) => sp.team_id === x.id).map((sp, i) => ({ id: sp.id, team_id: x.id, name: sp.name, email: null, categories: [], order_hint: i, created_at: "" })),
    })),
    adjudicators: judgeNames.map((n) => ({
      id: `adj:${n}`, tournament_id: id, institution_id: null, name: n, email: null, rating: 0, is_independent: false, active: true, access_token: "", token_rotated_at: null, created_at: "",
    })),
    rooms: roomNames.map((n) => ({ id: `room:${n}`, tournament_id: id, name: n, priority: 0, active: true, created_at: "" })),
    conflicts: [],
    rounds: shownRounds,
    motions: motions.map((m) => ({ id: m.id, round_id: m.round_id, seq: m.seq, text: m.text, info_slide: m.info_slide, created_at: "" })),
    debates,
    ballots: [],
    teamResults: teamResults.map((r, i) => ({ id: `${i}`, ...r, speaker_total: r.speaker_total === null ? null : Number(r.speaker_total), margin: r.margin === null ? null : Number(r.margin), votes_for: 0, votes_against: 0 })),
    speakerResults: speakerResults.map((r, i) => ({ id: `${i}`, debate_id: "", ...r, score: Number(r.score) })),
    breakEntries: breakRows.map((b, i) => ({ id: `${i}`, tournament_id: id, category: b.category, team_id: b.team_id, rank: b.rank, remark: b.remark, created_at: "" })),
  };
}
