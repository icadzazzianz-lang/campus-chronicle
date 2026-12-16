/**
 * Tabular views (standings, speaker tabs, draws, break) shared by the admin
 * pages, public pages, CSV and PDF exports.
 */
import type { TournamentState } from "./state";
import { debatesOf, speakerStandings, teamStandings } from "./state";

export interface Table {
  title: string;
  headers: string[];
  rows: (string | number)[][];
  /** Column indexes that are numeric (right-aligned). */
  numeric?: number[];
}

const fmt = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? "" : x.toFixed(d));

export function teamTab(s: TournamentState, opts: { confirmedOnly?: boolean } = { confirmedOnly: true }): Table {
  const prelims = s.rounds.filter((r) => r.stage === "prelim" && (!opts.confirmedOnly || r.status === "confirmed")).sort((a, b) => a.seq - b.seq);
  const inst = new Map(s.institutions.map((i) => [i.id, i.code]));
  const team = new Map(s.teams.map((t) => [t.id, t]));
  const pointsLabel = s.format.resultType === "ranks" ? "Points" : "Wins";
  const rows = teamStandings(s, opts).map((r) => {
    const t = team.get(r.teamId)!;
    return [
      `${r.rank}${r.tied ? "=" : ""}`,
      t.name,
      t.institution_id ? inst.get(t.institution_id) ?? "" : "",
      r.points,
      fmt(r.speakerTotal),
      fmt(r.margin),
      r.drawStrength,
      ...prelims.map((ro) => {
        const x = r.byRound[ro.seq];
        if (!x) return "";
        const res = s.format.resultType === "ranks" ? `${x.points}` : x.points ? "W" : "L";
        return `${res} ${x.side.toUpperCase()}`;
      }),
    ];
  });
  return {
    title: "Team standings",
    headers: ["Rank", "Team", "Institution", pointsLabel, "Speaks", "Margin", "Draw str.", ...prelims.map((r) => r.abbreviation)],
    rows,
    numeric: [3, 4, 5, 6],
  };
}

export function speakerTab(s: TournamentState, reply = false): Table {
  const prelims = s.rounds.filter((r) => r.stage === "prelim" && r.status === "confirmed").sort((a, b) => a.seq - b.seq);
  const team = new Map(s.teams.map((t) => [t.id, t]));
  const speaker = new Map(s.teams.flatMap((t) => t.speakers.map((sp) => [sp.id, sp] as const)));
  const rows = speakerStandings(s, reply).map((r) => [
    `${r.rank}${r.tied ? "=" : ""}`,
    speaker.get(r.speakerId)?.name ?? "",
    team.get(r.teamId)?.name ?? "",
    fmt(r.total, 2),
    fmt(r.average, 2),
    fmt(r.stdev, 2),
    r.speeches,
    ...prelims.map((ro) => fmt(r.byRound[ro.seq], reply ? 1 : 0)),
  ]);
  return {
    title: reply ? "Reply speaker tab" : "Speaker tab",
    headers: ["Rank", "Speaker", "Team", "Total", "Average", "Std dev", "Speeches", ...prelims.map((r) => r.abbreviation)],
    rows,
    numeric: [3, 4, 5, 6],
  };
}

export function drawTable(s: TournamentState, roundId: string, opts: { withJudges?: boolean } = { withJudges: true }): Table {
  const round = s.rounds.find((r) => r.id === roundId)!;
  const team = new Map(s.teams.map((t) => [t.id, t.name]));
  const room = new Map(s.rooms.map((r) => [r.id, r.name]));
  const adj = new Map(s.adjudicators.map((a) => [a.id, a.name]));
  const rows = debatesOf(s, roundId).map((d) => {
    const sides = s.format.sides.map((side) => team.get(d.teams.find((t) => t.side === side)?.team_id ?? "") ?? "");
    const chair = d.adjudicators.filter((a) => a.role === "chair").map((a) => adj.get(a.adjudicator_id) ?? "").join(", ");
    const panel = d.adjudicators.filter((a) => a.role === "panellist").map((a) => adj.get(a.adjudicator_id) ?? "").join(", ");
    const trainees = d.adjudicators.filter((a) => a.role === "trainee").map((a) => adj.get(a.adjudicator_id) ?? "").join(", ");
    return [room.get(d.room_id ?? "") ?? `#${d.room_rank}`, ...sides, ...(opts.withJudges ? [chair, panel, trainees] : [])];
  });
  return {
    title: `${round.name} draw`,
    headers: ["Room", ...s.format.sides.map((x) => s.format.sideLabels[x] ?? x), ...(opts.withJudges ? ["Chair", "Panellists", "Trainees"] : [])],
    rows,
  };
}

export function breakTable(s: TournamentState): Table {
  const team = new Map(s.teams.map((t) => [t.id, t]));
  const inst = new Map(s.institutions.map((i) => [i.id, i.code]));
  return {
    title: "Break",
    headers: ["Seed", "Team", "Institution", "Remark"],
    rows: s.breakEntries.filter((b) => b.category === "open").map((b) => {
      const t = team.get(b.team_id);
      return [b.rank, t?.name ?? "", t?.institution_id ? inst.get(t.institution_id) ?? "" : "", b.remark ?? ""];
    }),
  };
}
