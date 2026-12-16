import { describe, expect, it } from "vitest";
import { generateDraw, bracketise, positionCost, sideCost, type RankedTeam } from "@/lib/engine/draw/pairing";
import { validateDraw, assignRooms } from "@/lib/engine/draw/validate-draw";
import { allocateAdjudicators } from "@/lib/engine/allocation/adjudicators";
import { computeTeamStandings, type TeamRoundResult } from "@/lib/engine/results/standings";
import { opponentsMap, sideCounts } from "@/lib/engine/draw/history";
import { parseTournamentConfig } from "@/lib/engine/config";
import { getFormat, type FormatDefinition } from "@/lib/engine/formats";
import { createRng, type Rng } from "@/lib/engine/rng";
import type { AdjudicatorInfo, DrawDebate, PastDebate, TeamInfo } from "@/lib/engine/types";

const ap = getFormat("ap");
const bp = getFormat("bp");
const config = parseTournamentConfig("ap", {});

function makeTeams(n: number, institutions: number): TeamInfo[] {
  return Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, name: `Team ${i + 1}`, institutionId: `I${i % institutions}` }));
}

/** Plays `rounds` rounds: draw → random results → standings, returning history. */
function simulate(format: FormatDefinition, teams: TeamInfo[], rounds: number, rng: Rng, cfg = config) {
  const history: PastDebate[] = [];
  const results: TeamRoundResult[] = [];
  const draws: DrawDebate[][] = [];
  for (let r = 1; r <= rounds; r++) {
    const standings = computeTeamStandings(teams.map((t) => t.id), results, cfg.teamTiebreakers);
    const ranked: RankedTeam[] = standings.map((s) => ({ teamId: s.teamId, points: s.points }));
    const draw = generateDraw({ format, config: cfg, teams, history, rng, method: r === 1 ? "random" : "power", standings: ranked });
    expect(draw.warnings).toEqual([]);
    draws.push(draw.debates);
    draw.debates.forEach((d, i) => {
      const order = rng.shuffle(d.teams);
      order.forEach((t, rank) =>
        results.push({
          roundSeq: r, debateId: `R${r}D${i}`, teamId: t.teamId, side: t.side,
          points: format.pointsByRank[rank], win: rank === 0, speakerTotal: 250 + rng.int(30), margin: 0,
        }),
      );
      history.push({ roundSeq: r, teams: d.teams, adjudicatorIds: [] });
    });
  }
  return { history, results, draws };
}

describe("helpers", () => {
  it("fold pairs top with bottom; high-high pairs neighbours", () => {
    expect(positionCost(0, 5, 6, "fold")).toBe(0);
    expect(positionCost(0, 1, 6, "fold")).toBeGreaterThan(0);
    expect(positionCost(0, 1, 6, "high_high")).toBe(0);
    expect(positionCost(0, 5, 6, "high_high")).toBeGreaterThan(0);
  });

  it("side cost is zero when each team is owed the side it gets", () => {
    expect(sideCost(1, -1)).toBe(0);
    expect(sideCost(1, 1)).toBeGreaterThan(sideCost(0, 0));
  });

  it("pulls up the lowest-ranked team of the bracket below into an odd bracket", () => {
    const standings: RankedTeam[] = [
      { teamId: "a", points: 2 }, { teamId: "b", points: 2 }, { teamId: "c", points: 2 },
      { teamId: "d", points: 1 }, { teamId: "e", points: 1 }, { teamId: "f", points: 1 },
      { teamId: "g", points: 0 }, { teamId: "h", points: 0 },
    ];
    const { placed, pullUps } = bracketise(standings, 2);
    expect(pullUps).toEqual(["f"]);
    expect(placed.filter((p) => p.bracket === 0).map((p) => p.teamId)).toEqual(["a", "b", "c", "f"]);
  });
});

describe("round 1", () => {
  it("avoids same-institution debates when possible (hard)", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const teams = makeTeams(24, 6);
      const draw = generateDraw({ format: ap, config, teams, history: [], rng: createRng(seed), method: "random" });
      const inst = new Map(teams.map((t) => [t.id, t.institutionId]));
      for (const d of draw.debates) expect(inst.get(d.teams[0].teamId)).not.toBe(inst.get(d.teams[1].teamId));
      expect(new Set(draw.debates.flatMap((d) => d.teams.map((t) => t.teamId))).size).toBe(24);
    }
  });

  it("is reproducible from the seed", () => {
    const teams = makeTeams(12, 4);
    const a = generateDraw({ format: ap, config, teams, history: [], rng: createRng(5), method: "random" });
    const b = generateDraw({ format: ap, config, teams, history: [], rng: createRng(5), method: "random" });
    expect(a.debates).toEqual(b.debates);
  });

  it("seeded draw keeps the top half apart", () => {
    const teams = makeTeams(8, 8).map((t, i) => ({ ...t, seed: i + 1 }));
    const draw = generateDraw({ format: ap, config, teams, history: [], rng: createRng(1), method: "seeded" });
    for (const d of draw.debates) {
      const seeds = d.teams.map((t) => Number(t.teamId.slice(1))).sort((x, y) => x - y);
      expect(seeds[0]).toBeLessThanOrEqual(4);
      expect(seeds[1]).toBeGreaterThan(4);
    }
  });

  it("refuses an odd number of teams", () => {
    const draw = generateDraw({ format: ap, config, teams: makeTeams(5, 5), history: [], rng: createRng(1), method: "random" });
    expect(draw.warnings[0].code).toBe("odd_teams");
  });
});

describe("power pairing (AP, 24 teams × 5 rounds)", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: no rematches, no institution clashes, balanced sides, within brackets`, () => {
      const teams = makeTeams(24, 8);
      const { history, draws, results } = simulate(ap, teams, 5, createRng(seed));
      // No rematches.
      for (const [, opps] of opponentsMap(history)) for (const [, n] of opps) expect(n).toBe(1);
      // Institutions never meet.
      const inst = new Map(teams.map((t) => [t.id, t.institutionId]));
      for (const d of history) expect(inst.get(d.teams[0].teamId)).not.toBe(inst.get(d.teams[1].teamId));
      // Sides: after 5 rounds every team has 2 or 3 of each.
      for (const [, c] of sideCounts(history, ap)) expect(Math.abs(c.gov - c.opp)).toBeLessThanOrEqual(1);
      // Brackets: in round 5 the points gap within a debate is at most 1.
      const pointsBefore5 = new Map<string, number>();
      for (const r of results.filter((x) => x.roundSeq < 5)) pointsBefore5.set(r.teamId, (pointsBefore5.get(r.teamId) ?? 0) + r.points);
      for (const d of draws[4]) {
        const [a, b] = d.teams.map((t) => pointsBefore5.get(t.teamId) ?? 0);
        expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
      }
    });
  }

  it("prefers pairings that give each team the side it is owed over exact fold", () => {
    // A and D have had Gov; B and C have had Opp. Fold would pair A–D (both owed Opp).
    const teams = ["A", "B", "C", "D"].map((id) => ({ id, name: id, institutionId: null }));
    const history: PastDebate[] = [
      { roundSeq: 1, teams: [{ teamId: "A", side: "gov" }, { teamId: "X", side: "opp" }], adjudicatorIds: [] },
      { roundSeq: 1, teams: [{ teamId: "D", side: "gov" }, { teamId: "Y", side: "opp" }], adjudicatorIds: [] },
      { roundSeq: 1, teams: [{ teamId: "W", side: "gov" }, { teamId: "B", side: "opp" }], adjudicatorIds: [] },
      { roundSeq: 1, teams: [{ teamId: "Z", side: "gov" }, { teamId: "C", side: "opp" }], adjudicatorIds: [] },
    ];
    const standings = ["A", "B", "C", "D"].map((teamId) => ({ teamId, points: 1 }));
    const draw = generateDraw({ format: ap, config, teams, history, rng: createRng(1), method: "power", standings });
    for (const d of draw.debates) {
      const gov = d.teams.find((t) => t.side === "gov")!.teamId;
      expect(["B", "C"]).toContain(gov);
    }
  });

  it("ranks rooms from the top bracket down", () => {
    const { draws } = simulate(ap, makeTeams(16, 8), 3, createRng(9));
    const brackets = draws[2].map((d) => d.bracket);
    expect([...brackets].sort((a, b) => b - a)).toEqual(brackets);
    expect(draws[2].map((d) => d.roomRank)).toEqual(draws[2].map((_, i) => i + 1));
  });

  it("falls back and reports when a rematch is unavoidable", () => {
    // Two teams that already met: the only possible pairing is a rematch.
    const teams = makeTeams(2, 2);
    const history: PastDebate[] = [{ roundSeq: 1, teams: [{ teamId: "T1", side: "gov" }, { teamId: "T2", side: "opp" }], adjudicatorIds: [] }];
    const draw = generateDraw({
      format: ap, config, teams, history, rng: createRng(1), method: "power",
      standings: [{ teamId: "T1", points: 1 }, { teamId: "T2", points: 0 }],
    });
    expect(draw.debates).toHaveLength(1);
    expect(draw.debates[0].teams.find((t) => t.teamId === "T1")!.side).toBe("opp"); // side swap
    const warnings = validateDraw({ format: ap, config, debates: draw.debates, teams, adjudicators: [], rooms: [], conflicts: [], history });
    expect(warnings.some((w) => w.code === "rematch")).toBe(true);
  });
});

describe("BP draw", () => {
  it("forms rooms of four and balances positions over four rounds", () => {
    const bpConfig = parseTournamentConfig("bp", {});
    const teams = makeTeams(16, 16);
    const { history } = simulate(bp, teams, 4, createRng(3), bpConfig);
    expect(history).toHaveLength(16);
    const counts = sideCounts(history, bp);
    let perfect = 0;
    for (const [, c] of counts) {
      const v = Object.values(c);
      expect(Math.max(...v)).toBeLessThanOrEqual(2);
      if (Math.max(...v) === 1) perfect++;
    }
    expect(perfect).toBeGreaterThanOrEqual(8);
  });
});

describe("adjudicator allocation", () => {
  const teams = makeTeams(8, 4);
  const draw = generateDraw({ format: ap, config, teams, history: [], rng: createRng(2), method: "random" }).debates;
  const judges = (n: number): AdjudicatorInfo[] =>
    Array.from({ length: n }, (_, i) => ({ id: `J${i + 1}`, name: `Judge ${i + 1}`, institutionId: null, rating: 10 - i * 0.5 }));

  it("puts the strongest judge in the top room and gives odd panels", () => {
    const r = allocateAdjudicators({ debates: draw, adjudicators: judges(12), teams, conflicts: [], history: [], panelSize: 3, avoidRepeat: true });
    expect(r.debates[0].adjudicators.find((a) => a.role === "chair")!.adjudicatorId).toBe("J1");
    // 12 judges, 4 rooms: 4 chairs + 8 panellists = all rooms on 3.
    for (const d of r.debates) expect(d.adjudicators).toHaveLength(3);
    expect(r.standby).toEqual([]);
  });

  it("uses single judges for lower rooms when there are not enough for panels", () => {
    const r = allocateAdjudicators({ debates: draw, adjudicators: judges(7), teams, conflicts: [], history: [], panelSize: 3, avoidRepeat: true });
    expect(r.debates.map((d) => d.adjudicators.length)).toEqual([3, 1, 1, 1]);
    expect(r.standby).toHaveLength(1);
  });

  it("respects institution and personal conflicts", () => {
    const js = judges(4).map((j, i) => ({ ...j, institutionId: i === 0 ? teams.find((t) => t.id === draw[0].teams[0].teamId)!.institutionId : null }));
    const conflicts = [{ adjudicatorId: "J2", teamId: draw[1].teams[1].teamId }];
    const r = allocateAdjudicators({ debates: draw, adjudicators: js, teams, conflicts, history: [], panelSize: 1, avoidRepeat: true });
    const warnings = validateDraw({ format: ap, config, debates: r.debates, teams, adjudicators: js, rooms: [], conflicts, history: [] })
      .filter((w) => w.code === "judge_conflict");
    expect(warnings).toEqual([]);
    expect(r.debates[0].adjudicators[0].adjudicatorId).not.toBe("J1");
  });

  it("passes over a conflicted top judge when there is only one room", () => {
    const one = [draw[0]];
    const conflicts = [{ adjudicatorId: "J1", teamId: one[0].teams[0].teamId }];
    const r = allocateAdjudicators({ debates: one, adjudicators: judges(5), teams, conflicts, history: [], panelSize: 3, avoidRepeat: true });
    const ids = r.debates[0].adjudicators.map((a) => a.adjudicatorId);
    expect(ids).not.toContain("J1");
    expect(r.debates[0].adjudicators.find((a) => a.role === "chair")!.adjudicatorId).toBe("J2");
    expect(ids).toHaveLength(3);
  });

  it("avoids sending a judge to the same team again", () => {
    const history: PastDebate[] = [{ roundSeq: 1, teams: draw[0].teams, adjudicatorIds: ["J1"] }];
    const r = allocateAdjudicators({ debates: draw, adjudicators: judges(4), teams, conflicts: [], history, panelSize: 1, avoidRepeat: true });
    const j1Room = r.debates.find((d) => d.adjudicators.some((a) => a.adjudicatorId === "J1"))!;
    expect(j1Room.teams.map((t) => t.teamId)).not.toContain(draw[0].teams[0].teamId);
  });

  it("reports too few judges", () => {
    const r = allocateAdjudicators({ debates: draw, adjudicators: judges(3), teams, conflicts: [], history: [], panelSize: 3, avoidRepeat: true });
    expect(r.warnings[0].code).toBe("not_enough_judges");
  });
});

describe("validateDraw", () => {
  it("flags panel size, missing chair, duplicates and missing teams", () => {
    const teams = makeTeams(4, 4);
    const debates: DrawDebate[] = [
      { roomRank: 1, bracket: 0, roomId: "R1", teams: [{ teamId: "T1", side: "gov" }, { teamId: "T2", side: "opp" }],
        adjudicators: [{ adjudicatorId: "J1", role: "chair" }, { adjudicatorId: "J2", role: "panellist" }] },
      { roomRank: 2, bracket: 0, roomId: "R1", teams: [{ teamId: "T1", side: "gov" }, { teamId: "T3", side: "opp" }],
        adjudicators: [{ adjudicatorId: "J2", role: "panellist" }] },
    ];
    const codes = validateDraw({ format: ap, config, debates, teams, adjudicators: [], rooms: [], conflicts: [], history: [] }).map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["panel_size", "no_chair", "team_duplicate", "team_missing", "judge_duplicate", "room_duplicate"]));
  });

  it("assigns the best rooms to the top debates", () => {
    const debates: DrawDebate[] = [2, 1].map((rank) => ({ roomRank: rank, bracket: 0, roomId: null, teams: [], adjudicators: [] }));
    const r = assignRooms(debates, [{ id: "small", name: "B", priority: 1 }, { id: "hall", name: "A", priority: 9 }]);
    expect(r.debates[0]).toMatchObject({ roomRank: 1, roomId: "hall" });
  });
});
