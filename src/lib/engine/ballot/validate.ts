/**
 * Validation of a single judge's ballot. Shared by the judge page (instant
 * feedback, works offline) and the server (authoritative).
 */
import type { FormatDefinition, Side } from "../formats";
import type { TournamentConfig } from "../config";
import { isMultiple } from "../config";
import type { Id } from "../types";

export interface ScoreEntry {
  side: Side;
  /** 1-based substantive position; for replies always 1. */
  position: number;
  isReply: boolean;
  speakerId: Id | null;
  score: number | null;
  /** Set on the second substantive speech of an iron-person. */
  iron?: boolean;
}

export interface BallotInput {
  scores: ScoreEntry[];
  /** Two-team formats. */
  winnerSide?: Side | null;
  /** BP: rank per side, 1 = first. */
  ranks?: Partial<Record<Side, number>> | null;
}

export interface BallotContext {
  format: FormatDefinition;
  config: Pick<TournamentConfig, "speakerScore" | "replyScore" | "allowLowPointWins">;
  /** Sides in this debate with the team's registered speakers. */
  teams: { side: Side; teamId: Id; speakerIds: Id[] }[];
  /** Elimination rounds without speaker scores: only the result is checked. */
  resultOnly?: boolean;
}

export interface BallotIssue {
  /** e.g. "gov.1", "gov.reply", "winner", "ranks" */
  field: string;
  message: string;
}

export interface BallotSummary {
  totals: Partial<Record<Side, number>>;
  /** Sides ordered by finishing position (from winner/ranks). */
  order: Side[];
}

export const slotKey = (side: Side, position: number, isReply: boolean) =>
  isReply ? `${side}.reply` : `${side}.${position}`;

/** Team totals (substantive + reply) from whatever scores are filled in. */
export function teamTotals(scores: ScoreEntry[]): Partial<Record<Side, number>> {
  const totals: Partial<Record<Side, number>> = {};
  for (const s of scores) {
    if (s.score === null || !Number.isFinite(s.score)) continue;
    totals[s.side] = round2((totals[s.side] ?? 0) + s.score);
  }
  return totals;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

export function validateBallot(input: BallotInput, ctx: BallotContext): { issues: BallotIssue[]; summary: BallotSummary } {
  const { format, config } = ctx;
  const issues: BallotIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, message });
  const sides = ctx.teams.map((t) => t.side);

  // --- Structure: every slot exactly once ---------------------------------
  const bySlot = new Map<string, ScoreEntry>();
  for (const s of input.scores) {
    if (!sides.includes(s.side)) {
      add(slotKey(s.side, s.position, s.isReply), `Side ${s.side} is not in this debate`);
      continue;
    }
    const k = slotKey(s.side, s.position, s.isReply);
    if (bySlot.has(k)) add(k, "This speech is entered twice");
    bySlot.set(k, s);
  }

  for (const team of ctx.resultOnly ? [] : ctx.teams) {
    const label = format.sideLabels[team.side] ?? team.side;
    const substantive: ScoreEntry[] = [];
    for (let p = 1; p <= format.speakersPerTeam; p++) {
      const k = slotKey(team.side, p, false);
      const s = bySlot.get(k);
      if (!s || !s.speakerId) {
        add(k, `${label}: choose the ${format.positionLabels[p - 1]}`);
      } else if (!team.speakerIds.includes(s.speakerId)) {
        add(k, `${label}: that speaker is not on this team`);
      }
      if (s) checkScore(k, s.score, config.speakerScore, `${label} ${format.positionLabels[p - 1]}`, add);
      if (s?.speakerId) substantive.push({ ...s, position: p });
    }

    // Same speaker twice only if marked iron-person; never three times.
    const counts = new Map<Id, ScoreEntry[]>();
    for (const s of substantive) counts.set(s.speakerId!, [...(counts.get(s.speakerId!) ?? []), s]);
    for (const [, entries] of counts) {
      if (entries.length > 2) {
        add(slotKey(team.side, entries[2].position, false), `${label}: a speaker cannot give more than two substantive speeches`);
      } else if (entries.length === 2 && !entries[1].iron && !entries[0].iron) {
        add(slotKey(team.side, entries[1].position, false), `${label}: same speaker twice — tick "iron-person" if this is intended`);
      }
    }

    if (format.hasReply) {
      const k = slotKey(team.side, 1, true);
      const r = bySlot.get(k);
      if (!r || !r.speakerId) {
        add(k, `${label}: choose the reply speaker`);
      } else {
        const eligible = substantive.filter((s) => format.replyEligiblePositions.includes(s.position)).map((s) => s.speakerId);
        if (!eligible.includes(r.speakerId)) {
          const allowed = format.replyEligiblePositions.map((p) => format.positionLabels[p - 1]).join(" or ");
          add(k, `${label}: the reply must be given by the ${allowed}`);
        }
      }
      if (r) checkScore(k, r.score, config.replyScore, `${label} reply`, add);
    }
  }

  // --- Result ---------------------------------------------------------------
  const totals = teamTotals(input.scores);
  // Only judge the result once every speech is validly filled in.
  const complete = !ctx.resultOnly && !issues.some((i) => i.field.includes("."));
  let order: Side[] = [];

  if (format.resultType === "winner") {
    const [a, b] = sides;
    const w = input.winnerSide;
    if (!w || !sides.includes(w)) {
      add("winner", "Select the winning team");
    } else {
      order = w === a ? [a, b] : [b, a];
    }
    if (complete) {
      if (totals[a] === totals[b]) {
        add("totals", `Team totals are tied (${totals[a]}). Adjust a score so one team is ahead.`);
      } else if (w && sides.includes(w) && !config.allowLowPointWins) {
        const loser = w === a ? b : a;
        if (totals[w]! < totals[loser]!) {
          add("winner", `${format.sideLabels[w]} is selected as winner but has fewer points (${totals[w]} vs ${totals[loser]})`);
        }
      }
    }
  } else {
    const ranks = input.ranks ?? {};
    const given = sides.map((s) => ranks[s]);
    const expected = sides.map((_, i) => i + 1);
    if (given.some((r) => r === undefined) || [...given].sort().join() !== expected.join()) {
      add("ranks", `Give each team a different rank from 1 to ${sides.length}`);
    } else {
      order = [...sides].sort((x, y) => ranks[x]! - ranks[y]!);
      if (complete) {
        const values = sides.map((s) => totals[s]);
        if (new Set(values).size !== values.length) add("totals", "Two teams have the same total. Adjust a score.");
        else if (!config.allowLowPointWins) {
          for (let i = 0; i + 1 < order.length; i++) {
            if (totals[order[i]]! < totals[order[i + 1]]!) {
              add("ranks", `${format.sideLabels[order[i]]} is ranked above ${format.sideLabels[order[i + 1]]} but has fewer points`);
            }
          }
        }
      }
    }
  }

  return { issues, summary: { totals, order } };
}

function checkScore(
  field: string,
  score: number | null,
  range: { min: number; max: number; step: number },
  label: string,
  add: (f: string, m: string) => void,
) {
  if (score === null || score === undefined || Number.isNaN(score)) {
    add(field, `${label}: enter a score`);
  } else if (score < range.min || score > range.max) {
    add(field, `${label}: score must be between ${range.min} and ${range.max}`);
  } else if (!isMultiple(score - range.min, range.step)) {
    add(field, `${label}: score must be in steps of ${range.step}`);
  }
}
