import { describe, expect, it } from "vitest";
import { FORMATS, getFormat, teamsPerDebate } from "@/lib/engine/formats";
import { parseTournamentConfig, safeParseTournamentConfig } from "@/lib/engine/config";
import { createRng } from "@/lib/engine/rng";
import { availableActions, transition, acceptsBallots, isDrawPublic } from "@/lib/engine/rounds/state-machine";

describe("formats", () => {
  it("defines AP, BP and WSDC", () => {
    expect(teamsPerDebate(getFormat("ap"))).toBe(2);
    expect(teamsPerDebate(getFormat("bp"))).toBe(4);
    expect(getFormat("ap").speakersPerTeam).toBe(3);
    expect(getFormat("bp").hasReply).toBe(false);
  });

  it("points-by-rank has one entry per team", () => {
    for (const f of Object.values(FORMATS)) {
      expect(f.pointsByRank).toHaveLength(f.sides.length);
      expect(f.positionLabels).toHaveLength(f.speakersPerTeam);
      for (const p of f.replyEligiblePositions) expect(p).toBeLessThan(f.speakersPerTeam);
    }
  });
});

describe("tournament config", () => {
  it("fills defaults for AP from an empty object", () => {
    const c = parseTournamentConfig("ap", {});
    expect(c.prelimRounds).toBe(5);
    expect(c.speakerScore).toEqual({ min: 70, max: 80, step: 1 });
    expect(c.replyScore).toEqual({ min: 35, max: 40, step: 0.5 });
    expect(c.votingPanelSizes).toEqual([1, 3]);
    expect(c.teamTiebreakers[0]).toBe("points");
    expect(c.pairing.method).toBe("fold");
    expect(c.allowPanelLowPointWins).toBe(true);
    expect(c.allowLowPointWins).toBe(false);
  });

  it("accepts overrides", () => {
    const c = parseTournamentConfig("ap", { prelimRounds: 6, silentRounds: [6], breakSize: 16 });
    expect(c.silentRounds).toEqual([6]);
  });

  it.each([
    ["even panel size", { votingPanelSizes: [1, 2] }],
    ["inverted score range", { speakerScore: { min: 80, max: 70 } }],
    ["range not a multiple of step", { replyScore: { min: 35, max: 40, step: 2 } }],
    ["silent round after last prelim", { prelimRounds: 5, silentRounds: [6] }],
    ["points not first tiebreaker", { teamTiebreakers: ["speaker_total", "points"] }],
    ["duplicate tiebreaker", { teamTiebreakers: ["points", "margin", "margin"] }],
    ["default panel not allowed", { allocation: { defaultPanelSize: 5 } }],
  ])("rejects %s", (_label, raw) => {
    expect(safeParseTournamentConfig("ap", raw).success).toBe(false);
  });
});

describe("rng", () => {
  it("is deterministic for a seed", () => {
    const a = createRng(42).shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
    const b = createRng(42).shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("round state machine", () => {
  it("walks the happy path", () => {
    let s = transition("draft", "release_draw");
    s = transition(s, "release_motion");
    s = transition(s, "start_debating");
    s = transition(s, "mark_ballots_in");
    s = transition(s, "confirm_results");
    expect(s).toBe("confirmed");
  });

  it("refuses skipping stages", () => {
    expect(() => transition("draft", "release_motion")).toThrow();
    expect(() => transition("debating", "confirm_results")).toThrow();
  });

  it("exposes visibility and ballot rules", () => {
    expect(isDrawPublic("draft")).toBe(false);
    expect(isDrawPublic("released")).toBe(true);
    expect(acceptsBallots("released")).toBe(false);
    expect(acceptsBallots("debating")).toBe(true);
    expect(acceptsBallots("confirmed")).toBe(false);
    expect(availableActions("confirmed")).toEqual(["reopen"]);
  });
});
