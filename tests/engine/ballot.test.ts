import { describe, expect, it } from "vitest";
import { validateBallot, type BallotInput, type ScoreEntry } from "@/lib/engine/ballot/validate";
import { decideDebate, type JudgeBallot } from "@/lib/engine/results/debate-result";
import { getFormat, type Side } from "@/lib/engine/formats";
import { parseTournamentConfig } from "@/lib/engine/config";

const ap = getFormat("ap");
const bp = getFormat("bp");
const config = parseTournamentConfig("ap", {});
const teams = [
  { side: "gov" as Side, teamId: "G", speakerIds: ["g1", "g2", "g3"] },
  { side: "opp" as Side, teamId: "O", speakerIds: ["o1", "o2", "o3"] },
];
const ctx = { format: ap, config, teams };

/** Builds a full AP ballot: substantive scores per side + reply. */
function apScores(gov: number[], opp: number[], replies: [number, number] = [37, 36]): ScoreEntry[] {
  const out: ScoreEntry[] = [];
  gov.forEach((s, i) => out.push({ side: "gov", position: i + 1, isReply: false, speakerId: `g${i + 1}`, score: s }));
  opp.forEach((s, i) => out.push({ side: "opp", position: i + 1, isReply: false, speakerId: `o${i + 1}`, score: s }));
  out.push({ side: "gov", position: 1, isReply: true, speakerId: "g1", score: replies[0] });
  out.push({ side: "opp", position: 1, isReply: true, speakerId: "o1", score: replies[1] });
  return out;
}

const fields = (b: BallotInput) => validateBallot(b, ctx).issues.map((i) => i.field);

describe("validateBallot", () => {
  it("accepts a correct ballot and computes totals", () => {
    const r = validateBallot({ scores: apScores([76, 75, 77], [74, 74, 75]), winnerSide: "gov" }, ctx);
    expect(r.issues).toEqual([]);
    expect(r.summary.totals).toEqual({ gov: 265, opp: 259 });
  });

  it("rejects out-of-range scores and wrong steps", () => {
    expect(fields({ scores: apScores([81, 75, 77], [74, 74, 75]), winnerSide: "gov" })).toContain("gov.1");
    expect(fields({ scores: apScores([76, 75, 77], [69, 74, 75]), winnerSide: "gov" })).toContain("opp.1");
    expect(fields({ scores: apScores([76.5, 75, 77], [74, 74, 75]), winnerSide: "gov" })).toContain("gov.1"); // step 1
    expect(fields({ scores: apScores([76, 75, 77], [74, 74, 75], [41, 36]), winnerSide: "gov" })).toContain("gov.reply");
    expect(fields({ scores: apScores([76, 75, 77], [74, 74, 75], [37.5, 36]), winnerSide: "gov" })).toEqual([]); // reply step 0.5
  });

  it("rejects tied totals", () => {
    expect(fields({ scores: apScores([75, 75, 75], [75, 75, 75], [37, 37]), winnerSide: "gov" })).toContain("totals");
  });

  it("rejects low-point wins unless allowed", () => {
    const b = { scores: apScores([74, 74, 74], [76, 76, 76]), winnerSide: "gov" as Side };
    expect(fields(b)).toContain("winner");
    const allowed = validateBallot(b, { ...ctx, config: { ...config, allowLowPointWins: true } });
    expect(allowed.issues).toEqual([]);
  });

  it("requires every speaker slot and a winner", () => {
    const scores = apScores([76, 75, 77], [74, 74, 75]).filter((s) => !(s.side === "opp" && s.position === 2 && !s.isReply));
    expect(fields({ scores, winnerSide: "gov" })).toContain("opp.2");
    expect(fields({ scores: apScores([76, 75, 77], [74, 74, 75]) })).toContain("winner");
  });

  it("blocks the same speaker twice unless marked iron-person", () => {
    const scores = apScores([76, 75, 77], [74, 74, 75]);
    scores[2] = { ...scores[2], speakerId: "g1" }; // g1 gives 1st and 3rd
    expect(fields({ scores, winnerSide: "gov" })).toContain("gov.3");
    scores[2] = { ...scores[2], iron: true };
    expect(fields({ scores, winnerSide: "gov" })).toEqual([]);
  });

  it("never allows three speeches by one speaker", () => {
    const scores = apScores([76, 75, 77], [74, 74, 75]).map((s) =>
      s.side === "gov" && !s.isReply ? { ...s, speakerId: "g1", iron: s.position > 1 } : s,
    );
    expect(fields({ scores, winnerSide: "gov" })).toContain("gov.3");
  });

  it("checks reply speaker eligibility and team membership", () => {
    const scores = apScores([76, 75, 77], [74, 74, 75]);
    scores[6] = { ...scores[6], speakerId: "g3" }; // 3rd speaker cannot reply
    expect(fields({ scores, winnerSide: "gov" })).toContain("gov.reply");
    const s2 = apScores([76, 75, 77], [74, 74, 75]);
    s2[0] = { ...s2[0], speakerId: "o3" };
    expect(fields({ scores: s2, winnerSide: "gov" })).toContain("gov.1");
  });

  it("validates BP ranks against totals", () => {
    const bpTeams = (["og", "oo", "cg", "co"] as Side[]).map((s) => ({ side: s, teamId: s, speakerIds: [`${s}1`, `${s}2`] }));
    const scores: ScoreEntry[] = bpTeams.flatMap((t, i) =>
      [1, 2].map((p) => ({ side: t.side, position: p, isReply: false, speakerId: `${t.side}${p}`, score: 70 + i })),
    );
    const bctx = { format: bp, config: parseTournamentConfig("bp", {}), teams: bpTeams };
    expect(validateBallot({ scores, ranks: { co: 1, cg: 2, oo: 3, og: 4 } }, bctx).issues).toEqual([]);
    expect(validateBallot({ scores, ranks: { og: 1, oo: 2, cg: 3, co: 4 } }, bctx).issues.map((i) => i.field)).toContain("ranks");
    expect(validateBallot({ scores, ranks: { og: 1, oo: 1, cg: 3, co: 4 } }, bctx).issues.map((i) => i.field)).toContain("ranks");
  });

  it("checks only the result for result-only elim ballots", () => {
    expect(validateBallot({ scores: [], winnerSide: "opp" }, { ...ctx, resultOnly: true }).issues).toEqual([]);
  });
});

describe("decideDebate (panels)", () => {
  const base = { format: ap, teams: teams.map(({ side, teamId }) => ({ side, teamId })) };
  const judge = (id: string, role: "chair" | "panellist", winner: Side, gov: number[], opp: number[]): JudgeBallot => ({
    adjudicatorId: id, role, winnerSide: winner, scores: apScores(gov, opp),
  });

  it("single judge decides", () => {
    const r = decideDebate({ ...base, config, ballots: [judge("a", "chair", "gov", [76, 75, 77], [74, 74, 75])] });
    expect(r.teams.find((t) => t.side === "gov")).toMatchObject({ win: true, points: 1, speakerTotal: 265, margin: 6, votesFor: 1 });
    expect(r.conflicts).toEqual([]);
  });

  it("decides 2–1 by majority and averages the majority's scores", () => {
    const ballots = [
      judge("a", "chair", "opp", [74, 74, 74], [76, 76, 76]),
      judge("b", "panellist", "gov", [77, 76, 76], [75, 75, 75]),
      judge("c", "panellist", "gov", [75, 76, 76], [75, 74, 75]),
    ];
    const r = decideDebate({ ...base, config, ballots });
    const gov = r.teams.find((t) => t.side === "gov")!;
    expect(gov).toMatchObject({ win: true, votesFor: 2, votesAgainst: 1 });
    // Majority (b, c) averages: gov 76,76,76 + reply 37 = 265; opp 75,74.5,75 + 36 = 260.5
    expect(gov.speakerTotal).toBe(265);
    expect(r.teams.find((t) => t.side === "opp")!.speakerTotal).toBe(260.5);
    expect(r.speakers.find((s) => s.speakerId === "o2")!.score).toBe(74.5);
  });

  it("averages all judges when configured, allowing a panel low-point win", () => {
    const ballots = [
      judge("a", "chair", "opp", [70, 70, 70], [80, 80, 80]),
      judge("b", "panellist", "gov", [76, 75, 75], [75, 75, 75]),
      judge("c", "panellist", "gov", [76, 75, 75], [75, 75, 75]),
    ];
    const all = { ...config, panelSpeakerAveraging: "all" as const };
    const r = decideDebate({ ...base, config: all, ballots });
    expect(r.teams.find((t) => t.side === "gov")!.win).toBe(true);
    expect(r.lowPointWin).toBe(true);
    expect(r.conflicts).toEqual([]);
    const strict = decideDebate({ ...base, config: { ...all, allowPanelLowPointWins: false }, ballots });
    expect(strict.conflicts.join()).toMatch(/low-point/);
  });

  it("flags judges disagreeing on who spoke", () => {
    const a = judge("a", "chair", "gov", [76, 75, 77], [74, 74, 75]);
    const b = judge("b", "panellist", "gov", [76, 75, 77], [74, 74, 75]);
    b.scores = b.scores.map((s) => (s.side === "gov" && s.position === 1 && !s.isReply ? { ...s, speakerId: "g2" } : s));
    const c = judge("c", "panellist", "gov", [76, 75, 77], [74, 74, 75]);
    expect(decideDebate({ ...base, config, ballots: [a, b, c] }).conflicts.join()).toMatch(/disagree on who spoke: gov.1/);
  });

  it("counts an iron-person's speeches for the team but once on the tab", () => {
    const a = judge("a", "chair", "gov", [76, 75, 77], [74, 74, 75]);
    a.scores = a.scores.map((s) => (s.side === "gov" && s.position === 3 && !s.isReply ? { ...s, speakerId: "g1", iron: true } : s));
    const r = decideDebate({ ...base, config, ballots: [a] });
    expect(r.teams.find((t) => t.side === "gov")!.speakerTotal).toBe(265);
    const g1 = r.speakers.filter((s) => s.speakerId === "g1" && !s.isReply);
    expect(g1.map((s) => s.countsForTab)).toEqual([true, false]);
  });

  it("an admin consensus ballot overrides the judges", () => {
    const ballots = [judge("a", "chair", "opp", [74, 74, 74], [76, 76, 76])];
    const consensus = judge("x", "chair", "gov", [77, 77, 77], [74, 74, 74]);
    consensus.adjudicatorId = null;
    const r = decideDebate({ ...base, config, ballots, consensus });
    expect(r.teams.find((t) => t.side === "gov")!.win).toBe(true);
  });

  it("BP uses the chair's ranking and awards 3/2/1/0", () => {
    const sides = ["og", "oo", "cg", "co"] as Side[];
    const ranks = { og: 2, oo: 1, cg: 4, co: 3 };
    const ballot: JudgeBallot = { adjudicatorId: "a", role: "chair", ranks, scores: [] };
    const r = decideDebate({ format: bp, config, teams: sides.map((s) => ({ side: s, teamId: s })), ballots: [ballot] });
    expect(Object.fromEntries(r.teams.map((t) => [t.side, t.points]))).toEqual({ og: 2, oo: 3, cg: 0, co: 1 });
    const other: JudgeBallot = { ...ballot, adjudicatorId: "b", role: "panellist", ranks: { ...ranks, og: 1, oo: 2 } };
    expect(decideDebate({ format: bp, config, teams: sides.map((s) => ({ side: s, teamId: s })), ballots: [ballot, other] }).conflicts).toHaveLength(1);
  });
});
