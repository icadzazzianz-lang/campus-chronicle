/**
 * Checks a (possibly hand-edited) draw and reports every rule it breaks.
 * Errors block release; warnings are shown to the admin.
 */
import type { FormatDefinition } from "../formats";
import type { TournamentConfig } from "../config";
import type { AdjudicatorInfo, ConflictInfo, DrawDebate, DrawWarning, Id, PastDebate, RoomInfo, TeamInfo } from "../types";
import { opponentsMap, sideCounts, judgeTeamCounts } from "./history";
import { conflictChecker } from "../allocation/adjudicators";

export interface ValidateDrawInput {
  format: FormatDefinition;
  config: Pick<TournamentConfig, "pairing" | "votingPanelSizes">;
  debates: DrawDebate[];
  teams: TeamInfo[]; // active teams expected in the draw
  adjudicators: AdjudicatorInfo[];
  rooms: RoomInfo[];
  conflicts: ConflictInfo[];
  history: PastDebate[];
  /** Elimination rounds: not every team is in the draw, rematches allowed. */
  elim?: boolean;
}

export function validateDraw(input: ValidateDrawInput): DrawWarning[] {
  const { format, debates } = input;
  const out: DrawWarning[] = [];
  const teamName = new Map(input.teams.map((t) => [t.id, t.name]));
  const adjName = new Map(input.adjudicators.map((a) => [a.id, a.name]));
  const teamById = new Map(input.teams.map((t) => [t.id, t]));
  const tn = (id: Id) => teamName.get(id) ?? "Unknown team";
  const an = (id: Id) => adjName.get(id) ?? "Unknown judge";

  // Teams: each active team exactly once.
  const teamSeen = new Map<Id, number>();
  debates.forEach((d, i) => d.teams.forEach((t) => {
    if (teamSeen.has(t.teamId)) {
      out.push({ severity: "error", code: "team_duplicate", debateIndex: i, message: `${tn(t.teamId)} is in two rooms` });
    }
    teamSeen.set(t.teamId, i);
  }));
  if (!input.elim) {
    for (const t of input.teams) {
      if (!teamSeen.has(t.id)) out.push({ severity: "error", code: "team_missing", message: `${t.name} is not in the draw` });
    }
  }

  // Judges: once per round; one chair; odd voting panel.
  const adjSeen = new Map<Id, number>();
  const sizes = input.config.votingPanelSizes;
  debates.forEach((d, i) => {
    for (const a of d.adjudicators) {
      if (adjSeen.has(a.adjudicatorId)) {
        out.push({ severity: "error", code: "judge_duplicate", debateIndex: i, message: `${an(a.adjudicatorId)} is in two rooms` });
      }
      adjSeen.set(a.adjudicatorId, i);
    }
    const chairs = d.adjudicators.filter((a) => a.role === "chair").length;
    const voters = d.adjudicators.filter((a) => a.role !== "trainee").length;
    if (chairs !== 1) {
      out.push({ severity: "error", code: "no_chair", debateIndex: i, message: chairs === 0 ? `Room ${i + 1} has no chair` : `Room ${i + 1} has ${chairs} chairs` });
    }
    if (voters > 0 && !sizes.includes(voters)) {
      out.push({ severity: "error", code: "panel_size", debateIndex: i, message: `Room ${i + 1} has ${voters} voting judges; allowed: ${sizes.join(" or ")}` });
    }
    if (d.teams.length !== format.sides.length) {
      out.push({ severity: "error", code: "team_missing", debateIndex: i, message: `Room ${i + 1} has ${d.teams.length} teams; needs ${format.sides.length}` });
    }
    const sideSet = new Set(d.teams.map((t) => t.side));
    if (sideSet.size !== d.teams.length || d.teams.some((t) => !format.sides.includes(t.side))) {
      out.push({ severity: "error", code: "team_duplicate", debateIndex: i, message: `Room ${i + 1} has invalid or repeated sides` });
    }
  });

  // Rooms.
  const roomSeen = new Set<Id>();
  debates.forEach((d, i) => {
    if (!d.roomId) {
      out.push({ severity: "warning", code: "room_missing", debateIndex: i, message: `Debate ${i + 1} has no room` });
    } else if (roomSeen.has(d.roomId)) {
      out.push({ severity: "error", code: "room_duplicate", debateIndex: i, message: `Two debates are in the same room` });
    } else roomSeen.add(d.roomId);
  });

  // Rematches and institution clashes.
  const opp = opponentsMap(input.history);
  const instSeverity = input.config.pairing.institutionConflict === "hard" ? "error" : "warning";
  debates.forEach((d, i) => {
    for (let x = 0; x < d.teams.length; x++) {
      for (let y = x + 1; y < d.teams.length; y++) {
        const a = d.teams[x].teamId, b = d.teams[y].teamId;
        if (!input.elim && format.sides.length === 2 && opp.get(a)?.has(b)) {
          out.push({ severity: "error", code: "rematch", debateIndex: i, message: `${tn(a)} and ${tn(b)} have already met` });
        }
        const ia = teamById.get(a)?.institutionId, ib = teamById.get(b)?.institutionId;
        if (!input.elim && ia && ia === ib) {
          out.push({ severity: instSeverity, code: "institution_clash", debateIndex: i, message: `${tn(a)} and ${tn(b)} are from the same institution` });
        }
      }
    }
  });

  // Side balance: after this round, no team more than 1 ahead on one side (2-team),
  // or any BP position held 2+ more times than another.
  if (!input.elim) {
    const counts = sideCounts([...input.history, { roundSeq: 0, teams: debates.flatMap((d) => d.teams), adjudicatorIds: [] }], format);
    debates.forEach((d, i) => {
      for (const t of d.teams) {
        const c = counts.get(t.teamId);
        if (!c) continue;
        const values = format.sides.map((s) => c[s] ?? 0);
        if (Math.max(...values) - Math.min(...values) >= 2) {
          out.push({
            severity: "warning",
            code: "side_imbalance",
            debateIndex: i,
            message: `${tn(t.teamId)} would have ${format.sides.map((s) => `${c[s] ?? 0}× ${s.toUpperCase()}`).join(", ")}`,
          });
        }
      }
    });
  }

  // Judge conflicts and repeats.
  const check = conflictChecker(input.adjudicators, input.teams, input.conflicts);
  const seen = judgeTeamCounts(input.history);
  debates.forEach((d, i) => {
    for (const a of d.adjudicators) {
      for (const t of d.teams) {
        if (check.withTeam(a.adjudicatorId, t.teamId)) {
          out.push({ severity: "error", code: "judge_conflict", debateIndex: i, message: `${an(a.adjudicatorId)} is conflicted with ${tn(t.teamId)}` });
        } else if ((seen.get(`${a.adjudicatorId}|${t.teamId}`) ?? 0) > 0) {
          out.push({ severity: "warning", code: "judge_repeat", debateIndex: i, message: `${an(a.adjudicatorId)} has already judged ${tn(t.teamId)}` });
        }
      }
      for (const b of d.adjudicators) {
        if (a.adjudicatorId < b.adjudicatorId && check.withAdj(a.adjudicatorId, b.adjudicatorId)) {
          out.push({ severity: "error", code: "judge_conflict", debateIndex: i, message: `${an(a.adjudicatorId)} and ${an(b.adjudicatorId)} are conflicted` });
        }
      }
    }
  });

  return out;
}

/** Gives the best rooms (highest priority) to the most important debates. */
export function assignRooms(debates: DrawDebate[], rooms: RoomInfo[]): { debates: DrawDebate[]; warnings: DrawWarning[] } {
  const sorted = [...rooms].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  const out = [...debates].sort((a, b) => a.roomRank - b.roomRank).map((d, i) => ({ ...d, roomId: sorted[i]?.id ?? null }));
  const warnings: DrawWarning[] = rooms.length < debates.length
    ? [{ severity: "error", code: "not_enough_rooms", message: `${rooms.length} rooms for ${debates.length} debates` }]
    : [];
  return { debates: out, warnings };
}
