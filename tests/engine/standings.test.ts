import { describe, expect, it } from "vitest";
import { computeTeamStandings, computeSpeakerStandings, type TeamRoundResult } from "@/lib/engine/results/standings";
import { TEAM_TIEBREAKERS } from "@/lib/engine/config";

const tb = [...TEAM_TIEBREAKERS];
const res = (roundSeq: number, debateId: string, teamId: string, win: boolean, speakerTotal: number, margin: number): TeamRoundResult => ({
  roundSeq, debateId, teamId, side: "gov", points: win ? 1 : 0, win, speakerTotal, margin,
});

describe("team standings", () => {
  it("ranks by wins, then speaker points, then margin", () => {
    const results = [
      res(1, "d1", "A", true, 260, 5), res(1, "d1", "B", false, 255, -5),
      res(1, "d2", "C", true, 262, 2), res(1, "d2", "D", false, 260, -2),
    ];
    const s = computeTeamStandings(["A", "B", "C", "D"], results, tb);
    expect(s.map((x) => x.teamId)).toEqual(["C", "A", "D", "B"]);
    expect(s.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
  });

  it("uses margin when wins and speaks are equal", () => {
    const results = [
      res(1, "d1", "A", true, 260, 2), res(1, "d1", "B", false, 258, -2),
      res(1, "d2", "C", true, 260, 8), res(1, "d2", "D", false, 252, -8),
    ];
    const s = computeTeamStandings(["A", "B", "C", "D"], results, tb);
    expect(s[0].teamId).toBe("C");
  });

  it("applies head-to-head only between two tied teams that met", () => {
    // A and B both 1 win, 520 speaks, 0 margin; B beat A in round 1.
    const results = [
      res(1, "d1", "B", true, 260, 1), res(1, "d1", "A", false, 260, -1),
      res(2, "d2", "A", true, 260, 1), res(2, "d2", "X", false, 259, -1),
      res(2, "d3", "B", false, 260, -1), res(2, "d3", "Y", true, 261, 1),
    ];
    const s = computeTeamStandings(["A", "B", "X", "Y"], results, ["points", "speaker_total", "margin", "head_to_head", "draw_strength"]);
    const order = s.map((x) => x.teamId);
    expect(order.indexOf("B")).toBeLessThan(order.indexOf("A"));
    expect(s.find((x) => x.teamId === "A")!.tied).toBe(false);
  });

  it("computes draw strength as the sum of opponents' points", () => {
    const results = [
      res(1, "d1", "A", true, 260, 1), res(1, "d1", "B", false, 259, -1),
      res(2, "d2", "B", true, 260, 1), res(2, "d2", "C", false, 259, -1),
    ];
    const s = computeTeamStandings(["A", "B", "C"], results, tb);
    expect(s.find((x) => x.teamId === "A")!.drawStrength).toBe(1); // B has 1 win
    expect(s.find((x) => x.teamId === "B")!.drawStrength).toBe(1); // A 1 + C 0
  });

  it("shares a rank when every tiebreaker is equal", () => {
    const s = computeTeamStandings(["A", "B"], [], tb);
    expect(s.map((x) => [x.rank, x.tied])).toEqual([[1, true], [1, true]]);
  });

  it("respects a custom tiebreaker order", () => {
    const results = [
      res(1, "d1", "A", true, 250, 9), res(1, "d1", "X", false, 241, -9),
      res(1, "d2", "B", true, 260, 1), res(1, "d2", "Y", false, 259, -1),
    ];
    expect(computeTeamStandings(["A", "B", "X", "Y"], results, ["points", "margin"])[0].teamId).toBe("A");
    expect(computeTeamStandings(["A", "B", "X", "Y"], results, ["points", "speaker_total"])[0].teamId).toBe("B");
  });
});

describe("speaker standings", () => {
  const speakers = [{ id: "s1", teamId: "A" }, { id: "s2", teamId: "A" }];
  const scores = [
    { roundSeq: 1, speakerId: "s1", teamId: "A", isReply: false, score: 76, countsForTab: true },
    { roundSeq: 2, speakerId: "s1", teamId: "A", isReply: false, score: 78, countsForTab: true },
    { roundSeq: 2, speakerId: "s1", teamId: "A", isReply: false, score: 70, countsForTab: false }, // iron 2nd speech
    { roundSeq: 1, speakerId: "s2", teamId: "A", isReply: false, score: 75, countsForTab: true },
    { roundSeq: 1, speakerId: "s2", teamId: "A", isReply: true, score: 38, countsForTab: true },
  ];

  it("totals, averages and standard deviation, excluding iron-person repeats", () => {
    const s = computeSpeakerStandings(speakers, scores);
    expect(s[0]).toMatchObject({ speakerId: "s1", total: 154, average: 77, stdev: 1, speeches: 2, rank: 1 });
    expect(s[1]).toMatchObject({ speakerId: "s2", total: 75, rank: 2 });
  });

  it("keeps replies in a separate tab", () => {
    const r = computeSpeakerStandings(speakers, scores, true);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ speakerId: "s2", total: 38 });
  });
});
