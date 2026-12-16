import { describe, expect, it } from "vitest";
import { seedOrder, planElimRound, computeBreak, type BreakEntry } from "@/lib/engine/elim/bracket";
import { computeTeamStandings } from "@/lib/engine/results/standings";
import { getFormat } from "@/lib/engine/formats";

const ap = getFormat("ap");
const bp = getFormat("bp");
const entries = (n: number): BreakEntry[] => Array.from({ length: n }, (_, i) => ({ teamId: `S${i + 1}`, seed: i + 1 }));

describe("elimination bracket", () => {
  it("uses standard seed order", () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("quarterfinals 1v8, 4v5, 2v7, 3v6 with the higher seed on the first side", () => {
    const plan = planElimRound(ap, entries(8), []);
    expect(plan.name).toBe("Quarterfinals");
    expect(plan.debates.map((d) => d.teams.map((t) => `${t.seed}${t.side}`))).toEqual([
      ["1gov", "8opp"], ["4gov", "5opp"], ["2gov", "7opp"], ["3gov", "6opp"],
    ]);
  });

  it("plays through to a champion; seeds 1 and 2 can only meet in the final", () => {
    const e = entries(8);
    const qf = planElimRound(ap, e, []);
    // Higher seed always wins.
    const win = (p: ReturnType<typeof planElimRound>) => p.debates.map((d) => ({ slot: d.slot, advancing: [d.teams[0].teamId] }));
    const sf = planElimRound(ap, e, [win(qf)]);
    expect(sf.name).toBe("Semifinals");
    expect(sf.debates.map((d) => d.teams.map((t) => t.seed))).toEqual([[1, 4], [2, 3]]);
    const gf = planElimRound(ap, e, [win(qf), win(sf)]);
    expect(gf.name).toBe("Grand Final");
    expect(gf.debates[0].teams.map((t) => t.seed)).toEqual([1, 2]);
    const done = planElimRound(ap, e, [win(qf), win(sf), win(gf)]);
    expect(done).toMatchObject({ done: true, champion: "S1" });
  });

  it("gives byes to top seeds when the break is not a power of two", () => {
    const e = entries(12);
    const partial = planElimRound(ap, e, []);
    expect(partial.name).toBe("Partial Octofinals");
    expect(partial.byes.map((b) => b.seed).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(partial.debates).toHaveLength(4);
    expect(partial.debates.map((d) => d.teams.map((t) => t.seed))).toEqual([[8, 9], [5, 12], [7, 10], [6, 11]]);
    // Lower seed wins everything → quarterfinal 1 v 9 etc.
    const results = partial.debates.map((d) => ({ slot: d.slot, advancing: [d.teams[1].teamId] }));
    const qf = planElimRound(ap, e, [results]);
    expect(qf.name).toBe("Quarterfinals");
    expect(qf.debates.map((d) => d.teams.map((t) => t.seed))).toEqual([[1, 9], [4, 12], [2, 10], [3, 11]]);
  });

  it("BP: rooms of four seeded by snake, top two advance", () => {
    const e = entries(8);
    const sf = planElimRound(bp, e, []);
    expect(sf.debates.map((d) => d.teams.map((t) => t.seed))).toEqual([[1, 4, 5, 8], [2, 3, 6, 7]]);
    const final = planElimRound(bp, e, [sf.debates.map((d) => ({ slot: d.slot, advancing: [d.teams[0].teamId, d.teams[1].teamId] }))]);
    expect(final.debates[0].teams.map((t) => t.seed)).toEqual([1, 2, 3, 4]);
    const done = planElimRound(bp, e, [
      sf.debates.map((d) => ({ slot: d.slot, advancing: [d.teams[0].teamId, d.teams[1].teamId] })),
      [{ slot: 0, advancing: ["S3"] }],
    ]);
    expect(done).toMatchObject({ done: true, champion: "S3" });
  });

  it("computes the break and flags a tie at the cut", () => {
    const standings = computeTeamStandings(["A", "B", "C"], [], ["points"]);
    const b = computeBreak(standings, 2);
    expect(b.entries).toHaveLength(2);
    expect(b.tieAtCut).toBe(true);
  });
});
