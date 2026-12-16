/**
 * Adjudicator allocation.
 *
 * 1. Panel sizes: every room needs a chair. Rooms get the configured panel
 *    size (1 or 3 voters) from the top room down while judges last; the rest
 *    get a single judge. Voting panels are always odd.
 * 2. Chairs = the highest-rated judges; assigned to rooms with the Hungarian
 *    algorithm, maximising Σ rating × room importance, with heavy penalties
 *    for conflicts and smaller ones for judging a team again.
 * 3. Panellists: the next-best judges, assigned the same way to panel seats
 *    (also avoiding conflicts with the chair), then pairwise swaps fix any
 *    panellist–panellist conflicts.
 * Unused judges are returned as `standby`.
 */
import type { AdjudicatorInfo, ConflictInfo, DrawDebate, DrawWarning, Id, PastDebate, TeamInfo } from "../types";
import { hungarian } from "../matching/hungarian";
import { judgeTeamCounts } from "../draw/history";

export const ALLOC_COST = {
  conflict: 1e6,
  repeat: 300,
  strength: 10,
} as const;

export interface AllocationRequest {
  debates: DrawDebate[]; // sorted by roomRank (1 first)
  adjudicators: AdjudicatorInfo[];
  teams: TeamInfo[];
  conflicts: ConflictInfo[];
  history: PastDebate[];
  panelSize: number; // 1 or 3
  avoidRepeat: boolean;
}

export interface AllocationResult {
  debates: DrawDebate[];
  standby: Id[];
  warnings: DrawWarning[];
}

/** Builds a fast "is this judge conflicted with that team / judge" checker. */
export function conflictChecker(adjs: AdjudicatorInfo[], teams: TeamInfo[], conflicts: ConflictInfo[]) {
  const adjInst = new Map(adjs.map((a) => [a.id, a.institutionId]));
  const teamInst = new Map(teams.map((t) => [t.id, t.institutionId]));
  const teamPairs = new Set<string>();
  const instPairs = new Set<string>();
  const adjPairs = new Set<string>();
  for (const c of conflicts) {
    if (c.teamId) teamPairs.add(`${c.adjudicatorId}|${c.teamId}`);
    if (c.institutionId) instPairs.add(`${c.adjudicatorId}|${c.institutionId}`);
    if (c.otherAdjudicatorId) {
      adjPairs.add(`${c.adjudicatorId}|${c.otherAdjudicatorId}`);
      adjPairs.add(`${c.otherAdjudicatorId}|${c.adjudicatorId}`);
    }
  }
  return {
    withTeam(adjId: Id, teamId: Id): boolean {
      if (teamPairs.has(`${adjId}|${teamId}`)) return true;
      const ti = teamInst.get(teamId);
      if (!ti) return false;
      return adjInst.get(adjId) === ti || instPairs.has(`${adjId}|${ti}`);
    },
    withAdj(a: Id, b: Id): boolean {
      return adjPairs.has(`${a}|${b}`);
    },
  };
}

export function allocateAdjudicators(req: AllocationRequest): AllocationResult {
  const debates = req.debates.map((d) => ({ ...d, adjudicators: [] as DrawDebate["adjudicators"] }));
  const warnings: DrawWarning[] = [];
  const n = debates.length;
  const judges = [...req.adjudicators].sort((a, b) => b.rating - a.rating);
  if (n === 0) return { debates, standby: judges.map((j) => j.id), warnings };

  if (judges.length < n) {
    warnings.push({
      severity: "error",
      code: "not_enough_judges",
      message: `${judges.length} judges for ${n} rooms: ${n - judges.length} room(s) have no chair. Add judges or remove teams.`,
    });
  }

  const extraPerPanel = Math.max(0, req.panelSize - 1);
  const panels = extraPerPanel > 0 ? Math.min(n, Math.floor(Math.max(0, judges.length - n) / extraPerPanel)) : 0;

  const check = conflictChecker(req.adjudicators, req.teams, req.conflicts);
  const seen = judgeTeamCounts(req.history);
  const importance = (k: number) => n - k; // room index 0 = most important

  const seatCost = (adj: AdjudicatorInfo, k: number, chairId?: Id) => {
    let c = -ALLOC_COST.strength * adj.rating * importance(k);
    for (const t of debates[k].teams) {
      if (check.withTeam(adj.id, t.teamId)) c += ALLOC_COST.conflict;
      if (req.avoidRepeat) c += ALLOC_COST.repeat * (seen.get(`${adj.id}|${t.teamId}`) ?? 0);
    }
    if (chairId && check.withAdj(adj.id, chairId)) c += ALLOC_COST.conflict;
    return c;
  };

  // --- Chairs -----------------------------------------------------------------
  // Rows = rooms, columns = every judge: the strength term makes the best
  // judges chair (top rooms first) while conflicted judges are passed over.
  const chairRooms = Math.min(n, judges.length);
  if (chairRooms) {
    const assign = hungarian(debates.slice(0, chairRooms).map((_, k) => judges.map((j) => seatCost(j, k))));
    assign.forEach((ji, k) => debates[k].adjudicators.push({ adjudicatorId: judges[ji].id, role: "chair" }));
  }
  const chairIds = new Set(debates.flatMap((d) => d.adjudicators.map((a) => a.adjudicatorId)));

  // --- Panellists ---------------------------------------------------------------
  const rest = judges.filter((j) => !chairIds.has(j.id));
  if (panels > 0 && rest.length) {
    const seats: number[] = [];
    for (let k = 0; k < panels; k++) for (let s = 0; s < extraPerPanel; s++) seats.push(k);
    const chairOf = (k: number) => debates[k].adjudicators.find((a) => a.role === "chair")?.adjudicatorId;
    const assign = hungarian(seats.map((k) => rest.map((j) => seatCost(j, k, chairOf(k)))));
    assign.forEach((ji, si) => debates[seats[si]].adjudicators.push({ adjudicatorId: rest[ji].id, role: "panellist" }));

    // Fix panellist–panellist conflicts by swapping with another room's panellist.
    for (let k = 0; k < panels; k++) {
      const ps = debates[k].adjudicators.filter((a) => a.role === "panellist");
      for (let i = 0; i < ps.length; i++) {
        for (let j = i + 1; j < ps.length; j++) {
          if (!check.withAdj(ps[i].adjudicatorId, ps[j].adjudicatorId)) continue;
          swapLoop: for (let k2 = 0; k2 < panels; k2++) {
            if (k2 === k) continue;
            for (const other of debates[k2].adjudicators) {
              if (other.role !== "panellist") continue;
              const a = ps[j].adjudicatorId, b = other.adjudicatorId;
              const okHere = debates[k].adjudicators.every((x) => x.adjudicatorId === a || !check.withAdj(b, x.adjudicatorId))
                && debates[k].teams.every((t) => !check.withTeam(b, t.teamId));
              const okThere = debates[k2].adjudicators.every((x) => x.adjudicatorId === b || !check.withAdj(a, x.adjudicatorId))
                && debates[k2].teams.every((t) => !check.withTeam(a, t.teamId));
              if (okHere && okThere) {
                ps[j].adjudicatorId = b;
                other.adjudicatorId = a;
                break swapLoop;
              }
            }
          }
        }
      }
    }
  }

  const used = new Set(debates.flatMap((d) => d.adjudicators.map((a) => a.adjudicatorId)));
  return { debates, standby: judges.filter((j) => !used.has(j.id)).map((j) => j.id), warnings };
}
