/**
 * Loads a tournament's full state in a few queries and converts it to engine
 * types. A 100-team tournament is a few thousand rows, so every operation
 * simply loads everything; this keeps the logic simple and always consistent.
 *
 * No `server-only` import: also used by scripts/seed-simulate.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AdjudicatorRow, BallotRow, ConflictRow, DebateAdjudicatorRow, DebateRow, DebateTeamResultRow, DebateTeamRow,
  InstitutionRow, MotionRow, RoomRow, RoundRow, SpeakerRoundResultRow, SpeakerRow, SpeakerScoreRow, TeamRow, TournamentRow,
  BreakEntryRow,
} from "@/lib/db/types";
import { parseTournamentConfig, type TournamentConfig } from "@/lib/engine/config";
import { getFormat, type FormatDefinition } from "@/lib/engine/formats";
import type { AdjudicatorInfo, ConflictInfo, PastDebate, RoomInfo, TeamInfo } from "@/lib/engine/types";
import { computeTeamStandings, computeSpeakerStandings, type TeamRoundResult } from "@/lib/engine/results/standings";

export type Db = SupabaseClient;

export interface DebateFull extends DebateRow {
  teams: DebateTeamRow[];
  adjudicators: DebateAdjudicatorRow[];
}

export interface BallotFull extends BallotRow {
  scores: SpeakerScoreRow[];
}

export interface TournamentState {
  tournament: TournamentRow;
  config: TournamentConfig;
  format: FormatDefinition;
  institutions: InstitutionRow[];
  teams: (TeamRow & { speakers: SpeakerRow[] })[];
  adjudicators: AdjudicatorRow[];
  rooms: RoomRow[];
  conflicts: ConflictRow[];
  rounds: RoundRow[];
  motions: MotionRow[];
  debates: DebateFull[];
  ballots: BallotFull[];
  teamResults: DebateTeamResultRow[];
  speakerResults: SpeakerRoundResultRow[];
  breakEntries: BreakEntryRow[];
}

async function all<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Fetches rows in pages of 1000 (PostgREST's default limit). */
async function paged<T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await all(make(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export async function loadState(db: Db, tournamentId: string): Promise<TournamentState> {
  const { data: tournament, error } = await db.from("tournaments").select("*").eq("id", tournamentId).single<TournamentRow>();
  if (error || !tournament) throw new Error(error?.message ?? "Tournament not found");
  const t = tournamentId;

  const [institutions, teams, adjudicators, rooms, conflicts, rounds, breakEntries] = await Promise.all([
    all<InstitutionRow>(db.from("institutions").select("*").eq("tournament_id", t)),
    all<TeamRow & { speakers: SpeakerRow[] }>(db.from("teams").select("*, speakers(*)").eq("tournament_id", t).order("name")),
    all<AdjudicatorRow>(db.from("adjudicators").select("*").eq("tournament_id", t).order("name")),
    all<RoomRow>(db.from("rooms").select("*").eq("tournament_id", t)),
    all<ConflictRow>(db.from("conflicts").select("*").eq("tournament_id", t)),
    all<RoundRow>(db.from("rounds").select("*").eq("tournament_id", t).order("seq")),
    all<BreakEntryRow>(db.from("break_entries").select("*").eq("tournament_id", t).order("rank")),
  ]);
  const roundIds = rounds.map((r) => r.id);
  let motions: MotionRow[] = [], debates: DebateFull[] = [];
  const ballots: BallotFull[] = [];
  let teamResults: DebateTeamResultRow[] = [], speakerResults: SpeakerRoundResultRow[] = [];
  if (roundIds.length) {
    [motions, debates, teamResults, speakerResults] = await Promise.all([
      all<MotionRow>(db.from("motions").select("*").in("round_id", roundIds).order("seq")),
      paged<DebateFull>((a, b) => db.from("debates").select("*, teams:debate_teams(*), adjudicators:debate_adjudicators(*)").in("round_id", roundIds).order("id").range(a, b)),
      paged<DebateTeamResultRow>((a, b) => db.from("debate_team_results").select("*").in("round_id", roundIds).order("id").range(a, b)),
      paged<SpeakerRoundResultRow>((a, b) => db.from("speaker_round_results").select("*").in("round_id", roundIds).order("id").range(a, b)),
    ]);
    const debateIds = debates.map((d) => d.id);
    for (let i = 0; i < debateIds.length; i += 200) {
      const chunk = debateIds.slice(i, i + 200);
      ballots.push(...(await paged<BallotFull>((a, b) => db.from("ballots").select("*, scores:speaker_scores(*)").in("debate_id", chunk).order("id").range(a, b))));
    }
  }
  const num = (x: unknown) => (x === null || x === undefined ? null : Number(x));
  for (const a of adjudicators) a.rating = Number(a.rating);
  for (const r of teamResults) { r.speaker_total = num(r.speaker_total); r.margin = num(r.margin); }
  for (const r of speakerResults) r.score = Number(r.score);
  for (const b of ballots) for (const s of b.scores) s.score = Number(s.score);
  for (const d of debates) d.bracket = num(d.bracket);

  return {
    tournament,
    config: parseTournamentConfig(tournament.format, tournament.config),
    format: getFormat(tournament.format),
    institutions, teams, adjudicators, rooms, conflicts, rounds, motions, debates, ballots, teamResults, speakerResults, breakEntries,
  };
}

// ---------------------------------------------------------------------------
// Conversions to engine types
// ---------------------------------------------------------------------------
export const toTeamInfo = (s: TournamentState): TeamInfo[] =>
  s.teams.filter((t) => t.active).map((t) => ({
    id: t.id, name: t.name, institutionId: t.institution_id, seed: t.seed,
    speakerIds: [...t.speakers].sort((a, b) => a.order_hint - b.order_hint).map((x) => x.id),
  }));

export const toAdjInfo = (s: TournamentState): AdjudicatorInfo[] =>
  s.adjudicators.filter((a) => a.active).map((a) => ({ id: a.id, name: a.name, institutionId: a.institution_id, rating: a.rating }));

export const toRoomInfo = (s: TournamentState): RoomInfo[] =>
  s.rooms.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, priority: r.priority }));

export const toConflicts = (s: TournamentState): ConflictInfo[] =>
  s.conflicts.map((c) => ({ adjudicatorId: c.adjudicator_id, teamId: c.team_id, institutionId: c.institution_id, otherAdjudicatorId: c.other_adjudicator_id }));

/** Debates of earlier prelim rounds (for rematches, sides, judge repeats). */
export function historyBefore(s: TournamentState, seq: number, stage: "prelim" | "all" = "prelim"): PastDebate[] {
  const rounds = new Map(s.rounds.map((r) => [r.id, r]));
  return s.debates
    .filter((d) => {
      const r = rounds.get(d.round_id)!;
      return r.seq < seq && (stage === "all" || r.stage === "prelim");
    })
    .map((d) => ({
      roundSeq: rounds.get(d.round_id)!.seq,
      teams: d.teams.map((t) => ({ teamId: t.team_id, side: t.side })),
      adjudicatorIds: d.adjudicators.filter((a) => a.role !== "trainee").map((a) => a.adjudicator_id),
    }));
}

/** Prelim team results, optionally only rounds before `beforeSeq` / only confirmed. */
export function prelimTeamResults(s: TournamentState, opts: { beforeSeq?: number; confirmedOnly?: boolean } = {}): TeamRoundResult[] {
  const rounds = new Map(s.rounds.map((r) => [r.id, r]));
  return s.teamResults
    .filter((r) => {
      const ro = rounds.get(r.round_id)!;
      if (ro.stage !== "prelim") return false;
      if (opts.beforeSeq !== undefined && ro.seq >= opts.beforeSeq) return false;
      if (opts.confirmedOnly && ro.status !== "confirmed") return false;
      return true;
    })
    .map((r) => ({
      roundSeq: rounds.get(r.round_id)!.seq, debateId: r.debate_id, teamId: r.team_id, side: r.side,
      points: r.points, win: r.win, speakerTotal: r.speaker_total, margin: r.margin,
    }));
}

export function teamStandings(s: TournamentState, opts: { beforeSeq?: number; confirmedOnly?: boolean } = {}) {
  return computeTeamStandings(toTeamInfo(s).map((t) => t.id), prelimTeamResults(s, opts), s.config.teamTiebreakers);
}

export function speakerStandings(s: TournamentState, reply = false) {
  const rounds = new Map(s.rounds.map((r) => [r.id, r]));
  const speakers = s.teams.filter((t) => t.active).flatMap((t) => t.speakers.map((sp) => ({ id: sp.id, teamId: t.id })));
  const scores = s.speakerResults
    .filter((r) => rounds.get(r.round_id)?.stage === "prelim" && rounds.get(r.round_id)?.status === "confirmed")
    .map((r) => ({ roundSeq: rounds.get(r.round_id)!.seq, speakerId: r.speaker_id, teamId: r.team_id, isReply: r.is_reply, score: r.score, countsForTab: r.counts_for_tab }));
  return computeSpeakerStandings(speakers, scores, reply);
}

export const roundById = (s: TournamentState, id: string) => s.rounds.find((r) => r.id === id);
export const debatesOf = (s: TournamentState, roundId: string) =>
  s.debates.filter((d) => d.round_id === roundId).sort((a, b) => a.room_rank - b.room_rank);
