/**
 * Decides one debate from its judges' ballots.
 *
 * Two-team formats: each voting judge (chair + panellists; trainees never
 * vote) has one vote; the majority wins. Speaker scores are averaged over
 * the majority judges or all voting judges (config). On a panel the vote
 * decides even when averaged points favour the loser ("low-point win"),
 * unless `allowPanelLowPointWins` is false, which flags a conflict.
 *
 * BP: decided by the chair's (consensus) ballot. Differing rankings on other
 * ballots are flagged as a conflict.
 *
 * An admin "consensus" ballot overrides all judge ballots.
 */
import type { FormatDefinition, Side } from "../formats";
import type { TournamentConfig } from "../config";
import type { ScoreEntry } from "../ballot/validate";
import { slotKey, teamTotals } from "../ballot/validate";
import type { Id } from "../types";

export interface JudgeBallot {
  adjudicatorId: Id | null; // null = admin consensus entry
  role: "chair" | "panellist";
  winnerSide?: Side | null;
  ranks?: Partial<Record<Side, number>> | null;
  scores: ScoreEntry[];
}

export interface DebateResultInput {
  format: FormatDefinition;
  config: Pick<TournamentConfig, "panelSpeakerAveraging" | "allowPanelLowPointWins">;
  teams: { side: Side; teamId: Id }[];
  /** Voting ballots only (trainee ballots excluded by the caller). */
  ballots: JudgeBallot[];
  /** Admin-entered ballot that overrides the judges, if any. */
  consensus?: JudgeBallot | null;
}

export interface TeamResult {
  teamId: Id;
  side: Side;
  points: number;
  win: boolean;
  /** Null when no speaker scores were recorded (e.g. elims). */
  speakerTotal: number | null;
  margin: number | null;
  votesFor: number;
  votesAgainst: number;
  /** Finishing position, 1 = first. */
  rank: number;
}

export interface SpeakerResult {
  speakerId: Id;
  teamId: Id;
  side: Side;
  position: number;
  isReply: boolean;
  score: number;
  /** False for an iron-person's second substantive speech. */
  countsForTab: boolean;
}

export interface DebateResult {
  teams: TeamResult[];
  speakers: SpeakerResult[];
  /** Reasons this debate needs admin review. Empty when clean. */
  conflicts: string[];
  lowPointWin: boolean;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function decideDebate(input: DebateResultInput): DebateResult {
  const { format, config, teams } = input;
  const sides = teams.map((t) => t.side);
  const conflicts: string[] = [];
  const ballots = input.consensus ? [input.consensus] : input.ballots;
  if (ballots.length === 0) throw new Error("decideDebate: no ballots");

  // ---- Finishing order and votes -------------------------------------------
  let order: Side[];
  const votes = new Map<Side, number>(sides.map((s) => [s, 0]));
  let counted: JudgeBallot[];

  if (format.resultType === "winner") {
    for (const b of ballots) {
      if (b.winnerSide) votes.set(b.winnerSide, (votes.get(b.winnerSide) ?? 0) + 1);
    }
    const [a, c] = sides;
    let winner: Side;
    if (votes.get(a)! === votes.get(c)!) {
      // Only possible with an even number of ballots (missing judge).
      const chair = ballots.find((b) => b.role === "chair") ?? ballots[0];
      winner = chair.winnerSide!;
      conflicts.push("Votes are tied; the chair's vote was used");
    } else {
      winner = votes.get(a)! > votes.get(c)! ? a : c;
    }
    order = winner === a ? [a, c] : [c, a];
    const majority = ballots.filter((b) => b.winnerSide === winner);
    counted = config.panelSpeakerAveraging === "majority" ? majority : ballots;
  } else {
    const chair = ballots.find((b) => b.role === "chair") ?? ballots[0];
    const ranks = chair.ranks ?? {};
    order = [...sides].sort((x, y) => (ranks[x] ?? 99) - (ranks[y] ?? 99));
    const key = (b: JudgeBallot) => sides.map((s) => b.ranks?.[s]).join(",");
    if (ballots.some((b) => key(b) !== key(chair))) conflicts.push("Judges submitted different rankings");
    for (const s of order.slice(0, 1)) votes.set(s, ballots.length);
    counted = [chair];
  }

  // ---- Speaker identities and averaged scores --------------------------------
  const hasScores = counted.some((b) => b.scores.length > 0);
  const speakers: SpeakerResult[] = [];
  const reference = counted.find((b) => b.role === "chair") ?? counted[0];
  const teamOf = new Map(teams.map((t) => [t.side, t.teamId]));

  if (hasScores) {
    // Speaker order disagreements among *all* voting ballots are a conflict.
    const slotSpeakers = new Map<string, Set<Id>>();
    for (const b of ballots) {
      for (const s of b.scores) {
        const k = slotKey(s.side, s.position, s.isReply);
        if (!slotSpeakers.has(k)) slotSpeakers.set(k, new Set());
        if (s.speakerId) slotSpeakers.get(k)!.add(s.speakerId);
      }
    }
    const mismatched = [...slotSpeakers.entries()].filter(([, ids]) => ids.size > 1).map(([k]) => k);
    if (mismatched.length) conflicts.push(`Judges disagree on who spoke: ${mismatched.join(", ")}`);
    const ironKeys = (b: JudgeBallot) => b.scores.filter((s) => s.iron).map((s) => slotKey(s.side, s.position, false)).sort().join();
    if (ballots.some((b) => ironKeys(b) !== ironKeys(ballots[0]))) conflicts.push("Judges disagree on iron-person speeches");

    const seenSubstantive = new Set<string>();
    const refSlots = [...reference.scores].sort(
      (x, y) => sides.indexOf(x.side) - sides.indexOf(y.side) || Number(x.isReply) - Number(y.isReply) || x.position - y.position,
    );
    for (const ref of refSlots) {
      const k = slotKey(ref.side, ref.position, ref.isReply);
      const values = counted
        .map((b) => b.scores.find((s) => slotKey(s.side, s.position, s.isReply) === k)?.score)
        .filter((v): v is number => typeof v === "number");
      if (!values.length || !ref.speakerId) continue;
      const score = round2(values.reduce((a, b) => a + b, 0) / values.length);
      let countsForTab = true;
      if (!ref.isReply) {
        const sk = `${ref.side}:${ref.speakerId}`;
        if (seenSubstantive.has(sk)) countsForTab = false; // iron-person's second speech
        seenSubstantive.add(sk);
      }
      speakers.push({
        speakerId: ref.speakerId,
        teamId: teamOf.get(ref.side)!,
        side: ref.side,
        position: ref.position,
        isReply: ref.isReply,
        score,
        countsForTab,
      });
    }
  }

  const totals: Partial<Record<Side, number>> = hasScores
    ? teamTotals(speakers.map((s) => ({ side: s.side, position: s.position, isReply: s.isReply, speakerId: s.speakerId, score: s.score })))
    : {};

  // ---- Low-point wins ---------------------------------------------------------
  let lowPointWin = false;
  if (hasScores) {
    for (let i = 0; i + 1 < order.length; i++) {
      if ((totals[order[i]] ?? 0) < (totals[order[i + 1]] ?? 0)) lowPointWin = true;
    }
    if (lowPointWin && ballots.length > 1 && !config.allowPanelLowPointWins) {
      conflicts.push("The winning team has fewer averaged points (low-point win is not allowed)");
    }
  }

  // ---- Team results -------------------------------------------------------------
  const teamResults: TeamResult[] = teams.map((t) => {
    const rank = order.indexOf(t.side) + 1;
    const total = hasScores ? (totals[t.side] ?? 0) : null;
    let margin: number | null = null;
    if (hasScores && sides.length === 2) {
      const other = sides.find((s) => s !== t.side)!;
      margin = round2((totals[t.side] ?? 0) - (totals[other] ?? 0));
    } else if (hasScores) {
      margin = 0; // margins are not meaningful in BP
    }
    const votesFor = votes.get(t.side) ?? 0;
    return {
      teamId: t.teamId,
      side: t.side,
      points: format.pointsByRank[rank - 1],
      win: rank === 1,
      speakerTotal: total,
      margin,
      votesFor,
      votesAgainst: format.resultType === "winner" ? ballots.length - votesFor : 0,
      rank,
    };
  });

  return { teams: teamResults, speakers, conflicts, lowPointWin };
}
