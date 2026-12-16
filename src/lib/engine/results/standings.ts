/**
 * Team and speaker standings from confirmed debate results.
 */
import type { TeamTiebreaker } from "../config";
import type { Side } from "../formats";
import type { Id } from "../types";

/** One team's result in one debate (mirrors debate_team_results). */
export interface TeamRoundResult {
  roundSeq: number;
  debateId: Id;
  teamId: Id;
  side: Side;
  points: number;
  win: boolean;
  speakerTotal: number | null;
  margin: number | null;
}

export interface TeamStanding {
  teamId: Id;
  rank: number;
  /** True if the rank is shared with another team. */
  tied: boolean;
  points: number;
  wins: number;
  speakerTotal: number;
  margin: number;
  drawStrength: number;
  rounds: number;
  opponents: Id[];
  /** Per-round points, keyed by round number. */
  byRound: Record<number, { points: number; side: Side; speakerTotal: number | null }>;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function computeTeamStandings(
  teamIds: Id[],
  results: TeamRoundResult[],
  tiebreakers: readonly TeamTiebreaker[],
): TeamStanding[] {
  const rows = new Map<Id, TeamStanding>();
  for (const id of teamIds) {
    rows.set(id, { teamId: id, rank: 0, tied: false, points: 0, wins: 0, speakerTotal: 0, margin: 0, drawStrength: 0, rounds: 0, opponents: [], byRound: {} });
  }
  const byDebate = new Map<Id, TeamRoundResult[]>();
  for (const r of results) {
    const row = rows.get(r.teamId);
    if (!row) continue;
    row.points += r.points;
    row.wins += r.win ? 1 : 0;
    row.speakerTotal = r2(row.speakerTotal + (r.speakerTotal ?? 0));
    row.margin = r2(row.margin + (r.margin ?? 0));
    row.rounds += 1;
    row.byRound[r.roundSeq] = { points: r.points, side: r.side, speakerTotal: r.speakerTotal };
    byDebate.set(r.debateId, [...(byDebate.get(r.debateId) ?? []), r]);
  }
  // Opponents and head-to-head records.
  const h2h = new Map<string, number>(); // "a|b" -> net points of a against b
  for (const debate of byDebate.values()) {
    for (const a of debate) {
      for (const b of debate) {
        if (a.teamId === b.teamId) continue;
        rows.get(a.teamId)?.opponents.push(b.teamId);
        const k = `${a.teamId}|${b.teamId}`;
        h2h.set(k, (h2h.get(k) ?? 0) + Math.sign(a.points - b.points));
      }
    }
  }
  for (const row of rows.values()) {
    row.drawStrength = row.opponents.reduce((s, o) => s + (rows.get(o)?.points ?? 0), 0);
  }

  const metric: Record<Exclude<TeamTiebreaker, "head_to_head">, (t: TeamStanding) => number> = {
    points: (t) => t.points,
    speaker_total: (t) => t.speakerTotal,
    margin: (t) => t.margin,
    draw_strength: (t) => t.drawStrength,
  };

  // Successively split tied groups by each tiebreaker.
  let groups: TeamStanding[][] = [[...rows.values()]];
  for (const tb of tiebreakers) {
    const next: TeamStanding[][] = [];
    for (const g of groups) {
      if (g.length === 1) {
        next.push(g);
        continue;
      }
      if (tb === "head_to_head") {
        // Only between exactly two tied teams that have met.
        if (g.length === 2) {
          const net = h2h.get(`${g[0].teamId}|${g[1].teamId}`);
          if (net !== undefined && net !== 0) {
            next.push(...(net > 0 ? [[g[0]], [g[1]]] : [[g[1]], [g[0]]]));
            continue;
          }
        }
        next.push(g);
        continue;
      }
      const f = metric[tb];
      const sorted = [...g].sort((a, b) => f(b) - f(a));
      let cur: TeamStanding[] = [];
      for (const t of sorted) {
        if (cur.length && Math.abs(f(cur[0]) - f(t)) > 1e-9) {
          next.push(cur);
          cur = [];
        }
        cur.push(t);
      }
      next.push(cur);
    }
    groups = next;
  }

  const out: TeamStanding[] = [];
  let rank = 1;
  for (const g of groups) {
    for (const t of g) {
      t.rank = rank;
      t.tied = g.length > 1;
      out.push(t);
    }
    rank += g.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Speakers
// ---------------------------------------------------------------------------
export interface SpeakerRoundScore {
  roundSeq: number;
  speakerId: Id;
  teamId: Id;
  isReply: boolean;
  score: number;
  countsForTab: boolean;
}

export interface SpeakerStanding {
  speakerId: Id;
  teamId: Id;
  rank: number;
  tied: boolean;
  total: number;
  average: number;
  stdev: number;
  speeches: number;
  byRound: Record<number, number>;
}

/**
 * Substantive speaker tab (reply = false) or reply tab (reply = true).
 * Ranked by total, then average. Iron-person second speeches excluded.
 */
export function computeSpeakerStandings(
  speakers: { id: Id; teamId: Id }[],
  scores: SpeakerRoundScore[],
  reply = false,
): SpeakerStanding[] {
  const data = new Map<Id, { teamId: Id; values: number[]; byRound: Record<number, number> }>();
  for (const s of speakers) data.set(s.id, { teamId: s.teamId, values: [], byRound: {} });
  for (const s of scores) {
    if (s.isReply !== reply || !s.countsForTab) continue;
    const d = data.get(s.speakerId);
    if (!d) continue;
    d.values.push(s.score);
    d.byRound[s.roundSeq] = s.score;
  }
  const rows: SpeakerStanding[] = [...data.entries()]
    .filter(([, d]) => !reply || d.values.length > 0)
    .map(([id, d]) => {
      const n = d.values.length;
      const total = r2(d.values.reduce((a, b) => a + b, 0));
      const average = n ? total / n : 0;
      const variance = n ? d.values.reduce((a, b) => a + (b - average) ** 2, 0) / n : 0;
      return { speakerId: id, teamId: d.teamId, rank: 0, tied: false, total, average: r2(average), stdev: r2(Math.sqrt(variance)), speeches: n, byRound: d.byRound };
    });
  rows.sort((a, b) => b.total - a.total || b.average - a.average);
  for (let i = 0; i < rows.length; i++) {
    const prev = rows[i - 1];
    const same = prev && prev.total === rows[i].total && prev.average === rows[i].average;
    rows[i].rank = same ? prev.rank : i + 1;
    if (same) {
      rows[i].tied = true;
      prev.tied = true;
    }
  }
  return rows;
}
