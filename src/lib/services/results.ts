/**
 * Turns ballots into debate results and statuses, and stores them.
 * Called after every ballot submission or edit; standings are computed on
 * read from the stored results, so editing a past ballot and refreshing its
 * round updates every ranking automatically.
 */
import type { BallotFull, Db, DebateFull, TournamentState } from "./state";
import { debatesOf, loadState, roundById } from "./state";
import { decideDebate, type DebateResult, type JudgeBallot } from "@/lib/engine/results/debate-result";
import type { DebateStatus, RoundRow } from "@/lib/db/types";
import type { ScoreEntry } from "@/lib/engine/ballot/validate";

export interface DebateOutcome {
  debateId: string;
  status: DebateStatus;
  /** Voting judges assigned / voting ballots received. */
  expected: number;
  received: number;
  result: DebateResult | null;
  /** Reasons to review (conflicts, late ballots). */
  issues: string[];
}

export function ballotToScores(b: BallotFull): ScoreEntry[] {
  // Iron-person: a speaker appearing a second time in substantive positions.
  const seen = new Set<string>();
  return [...b.scores]
    .sort((x, y) => Number(x.is_reply) - Number(y.is_reply) || x.position - y.position)
    .map((s) => {
      const k = `${s.side}:${s.speaker_id}`;
      const iron = !s.is_reply && seen.has(k);
      if (!s.is_reply) seen.add(k);
      return { side: s.side, position: s.position, isReply: s.is_reply, speakerId: s.speaker_id, score: s.score, iron };
    });
}

export function evaluateDebate(s: TournamentState, d: DebateFull, round: RoundRow): DebateOutcome {
  const voters = d.adjudicators.filter((a) => a.role !== "trainee");
  const roleOf = new Map(voters.map((a) => [a.adjudicator_id, a.role]));
  const active = s.ballots.filter((b) => b.debate_id === d.id && b.status === "active");
  const voting = active.filter((b) => b.adjudicator_id && roleOf.has(b.adjudicator_id));
  const consensus = active.find((b) => b.adjudicator_id === null) ?? null;
  const toJudge = (b: BallotFull): JudgeBallot => ({
    adjudicatorId: b.adjudicator_id,
    role: b.adjudicator_id && roleOf.get(b.adjudicator_id) === "panellist" ? "panellist" : "chair",
    winnerSide: b.winner_side,
    ranks: b.ranks,
    scores: ballotToScores(b),
  });
  const issues: string[] = [];
  if (round.confirmed_at) {
    const confirmedAt = Date.parse(round.confirmed_at);
    const late = active.filter((b) => b.adjudicator_id && Date.parse(b.submitted_at) > confirmedAt);
    if (late.length) issues.push("A ballot arrived after results were confirmed");
  }

  const base = { debateId: d.id, expected: voters.length, received: voting.length };
  const ready = !!consensus || (voters.length > 0 && voting.length >= voters.length);
  if (!ready) {
    const status: DebateStatus = voting.length === 0 && !consensus ? "pending" : "partial";
    return { ...base, status: issues.length ? "conflict" : status, result: null, issues };
  }
  const result = decideDebate({
    format: s.format,
    config: s.config,
    teams: d.teams.map((t) => ({ side: t.side, teamId: t.team_id })),
    ballots: voting.map(toJudge),
    consensus: consensus ? toJudge(consensus) : null,
  });
  // An admin consensus ballot settles any disagreement between judges.
  if (!consensus) issues.push(...result.conflicts);
  let status: DebateStatus = issues.length ? "conflict" : "submitted";
  if (round.status === "confirmed" && !issues.length) status = "confirmed";
  return { ...base, status, result, issues };
}

/** Recomputes and stores results/statuses for a round. Returns the outcomes. */
export async function refreshRound(db: Db, tournamentId: string, roundId: string): Promise<{ outcomes: DebateOutcome[]; allIn: boolean }> {
  const s = await loadState(db, tournamentId);
  const round = roundById(s, roundId);
  if (!round) throw new Error("Round not found");
  const outcomes = debatesOf(s, roundId).map((d) => evaluateDebate(s, d, round));
  const allIn = outcomes.length > 0 && outcomes.every((o) => o.status === "submitted" || o.status === "confirmed");

  if (round.status !== "confirmed") {
    const teams = outcomes.flatMap((o) =>
      (o.result?.teams ?? []).map((t) => ({
        debate_id: o.debateId, team_id: t.teamId, side: t.side, points: t.points, win: t.win,
        speaker_total: t.speakerTotal, margin: t.margin, votes_for: t.votesFor, votes_against: t.votesAgainst,
      })),
    );
    const speakers = outcomes.flatMap((o) =>
      (o.result?.speakers ?? []).map((sp) => ({
        debate_id: o.debateId, speaker_id: sp.speakerId, team_id: sp.teamId, position: sp.position,
        is_reply: sp.isReply, score: sp.score, counts_for_tab: sp.countsForTab,
      })),
    );
    const status = outcomes.map((o) => ({ debate_id: o.debateId, status: o.status }));
    const { error } = await db.rpc("save_round_results", { p_round: roundId, p_teams: teams, p_speakers: speakers, p_status: status });
    if (error) throw new Error(error.message);

    // Everything in → move the round to "ballots in" automatically.
    if (allIn && (round.status === "motion_released" || round.status === "debating")) {
      const { error: e2 } = await db.rpc("round_transition", {
        p_round: roundId, p_from: round.status, p_to: "ballots_in", p_action: "round.ballots_in",
      });
      if (e2 && !/expected/.test(e2.message)) throw new Error(e2.message);
    }
  }
  return { outcomes, allIn };
}
