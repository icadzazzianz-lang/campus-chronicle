/**
 * Round creation and draw generation (prelims and elims).
 */
import type { Db, TournamentState } from "./state";
import {
  debatesOf, historyBefore, loadState, roundById, teamStandings, toAdjInfo, toConflicts, toRoomInfo, toTeamInfo,
} from "./state";
import { generateDraw } from "@/lib/engine/draw/pairing";
import { allocateAdjudicators } from "@/lib/engine/allocation/adjudicators";
import { assignRooms, validateDraw } from "@/lib/engine/draw/validate-draw";
import { planElimRound, type ElimResult } from "@/lib/engine/elim/bracket";
import { createRng } from "@/lib/engine/rng";
import type { DrawDebate, DrawWarning } from "@/lib/engine/types";
import type { RoundRow } from "@/lib/db/types";

/** JSON shape accepted by the save_draw database function. */
export function drawToPayload(debates: DrawDebate[], elimSlots?: (number | null)[]) {
  return debates.map((d, i) => ({
    room_id: d.roomId,
    room_rank: d.roomRank,
    bracket: d.bracket,
    elim_slot: elimSlots?.[i] ?? null,
    teams: d.teams.map((t) => ({ team_id: t.teamId, side: t.side })),
    adjudicators: d.adjudicators.map((a) => ({ adjudicator_id: a.adjudicatorId, role: a.role })),
  }));
}

export function stateDrawToEngine(s: TournamentState, roundId: string): DrawDebate[] {
  return debatesOf(s, roundId).map((d) => ({
    roomRank: d.room_rank,
    bracket: d.bracket ?? 0,
    roomId: d.room_id,
    teams: s.format.sides.flatMap((side) => d.teams.filter((t) => t.side === side).map((t) => ({ teamId: t.team_id, side }))),
    adjudicators: [...d.adjudicators]
      .sort((a, b) => ["chair", "panellist", "trainee"].indexOf(a.role) - ["chair", "panellist", "trainee"].indexOf(b.role))
      .map((a) => ({ adjudicatorId: a.adjudicator_id, role: a.role })),
  }));
}

export function checkDraw(s: TournamentState, round: RoundRow, debates: DrawDebate[]): DrawWarning[] {
  const teams = toTeamInfo(s);
  const elimTeams = round.stage === "elim" ? new Set(debates.flatMap((d) => d.teams.map((t) => t.teamId))) : null;
  return validateDraw({
    format: s.format,
    config: s.config,
    debates,
    teams: elimTeams ? teams.filter((t) => elimTeams.has(t.id)) : teams,
    adjudicators: toAdjInfo(s),
    rooms: toRoomInfo(s),
    conflicts: toConflicts(s),
    history: historyBefore(s, round.seq),
    elim: round.stage === "elim",
  });
}

const seedFrom = (s: string) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** Creates the next prelim round row (draft) if it does not exist yet. */
export async function createPrelimRound(db: Db, s: TournamentState, seq: number): Promise<RoundRow> {
  const existing = s.rounds.find((r) => r.seq === seq);
  if (existing) return existing;
  const { data, error } = await db
    .from("rounds")
    .insert({
      tournament_id: s.tournament.id,
      seq,
      name: `Round ${seq}`,
      abbreviation: `R${seq}`,
      stage: "prelim",
      draw_method: seq === 1 ? s.config.roundOneMethod : "power",
      is_silent: s.config.silentRounds.includes(seq),
    })
    .select("*")
    .single<RoundRow>();
  if (error) throw new Error(error.message);
  return data;
}

export interface GeneratedDraw {
  debates: DrawDebate[];
  warnings: DrawWarning[];
  standby: string[];
}

/** Generates (and saves) a fresh draft draw for a prelim round. */
export async function generatePrelimDraw(db: Db, tournamentId: string, roundId: string, seedSalt = ""): Promise<GeneratedDraw> {
  const s = await loadState(db, tournamentId);
  const round = roundById(s, roundId);
  if (!round) throw new Error("Round not found");
  if (round.stage !== "prelim") throw new Error("Use the elimination draw for elimination rounds");

  // Power pairing uses all earlier prelims, which must be confirmed.
  const earlier = s.rounds.filter((r) => r.stage === "prelim" && r.seq < round.seq);
  const unconfirmed = earlier.filter((r) => r.status !== "confirmed");
  if (unconfirmed.length) throw new Error(`Confirm the results of ${unconfirmed.map((r) => r.name).join(", ")} first`);

  const teams = toTeamInfo(s);
  const history = historyBefore(s, round.seq);
  const rng = createRng(seedFrom(`${round.id}:${seedSalt}`));
  const method = round.seq === 1 ? (round.draw_method === "seeded" ? "seeded" : "random") : "power";
  const standings = method === "power"
    ? teamStandings(s, { beforeSeq: round.seq }).map((x) => ({ teamId: x.teamId, points: x.points }))
    : undefined;

  const draw = generateDraw({ format: s.format, config: s.config, teams, history, rng, method, standings });
  if (draw.warnings.some((w) => w.severity === "error")) return { debates: [], warnings: draw.warnings, standby: [] };

  const rooms = assignRooms(draw.debates, toRoomInfo(s));
  const alloc = allocateAdjudicators({
    debates: rooms.debates,
    adjudicators: toAdjInfo(s),
    teams,
    conflicts: toConflicts(s),
    history,
    panelSize: s.config.allocation.defaultPanelSize,
    avoidRepeat: s.config.allocation.avoidRepeatJudgeTeam,
  });
  await saveDraw(db, roundId, alloc.debates, undefined, "draw.generate");
  const warnings = [...rooms.warnings, ...alloc.warnings, ...checkDraw(s, round, alloc.debates)];
  return { debates: alloc.debates, warnings: dedupe(warnings), standby: alloc.standby };
}

export async function saveDraw(db: Db, roundId: string, debates: DrawDebate[], elimSlots?: (number | null)[], action = "draw.save") {
  const { error } = await db.rpc("save_draw", { p_round: roundId, p_debates: drawToPayload(debates, elimSlots), p_action: action });
  if (error) throw new Error(error.message);
}

function dedupe(ws: DrawWarning[]) {
  const seen = new Set<string>();
  return ws.filter((w) => {
    const k = `${w.code}|${w.debateIndex}|${w.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Eliminations
// ---------------------------------------------------------------------------
/** Results of elimination rounds played so far, in order, for the bracket planner. */
export function elimHistory(s: TournamentState): { results: ElimResult[][]; pendingRound?: RoundRow } {
  const elims = s.rounds.filter((r) => r.stage === "elim").sort((a, b) => a.seq - b.seq);
  const results: ElimResult[][] = [];
  for (const r of elims) {
    if (r.status !== "confirmed") return { results, pendingRound: r };
    const debates = debatesOf(s, r.id);
    results.push(debates.map((d) => {
      const tr = s.teamResults.filter((x) => x.debate_id === d.id);
      const ranked = [...tr].sort((a, b) => b.points - a.points);
      const isFinalBP = s.format.sides.length === 4 && debates.length === 1;
      const advance = s.format.sides.length === 2 ? 1 : isFinalBP ? 1 : 2;
      return { slot: d.elim_slot ?? 0, advancing: ranked.slice(0, advance).map((x) => x.team_id) };
    }));
  }
  return { results };
}

/** Creates the next elimination round from the break, with a draft draw. */
export async function createNextElimRound(db: Db, tournamentId: string): Promise<{ round?: RoundRow; done?: boolean; champion?: string; warnings: DrawWarning[] }> {
  const s = await loadState(db, tournamentId);
  const breakEntries = s.breakEntries.filter((b) => b.category === "open").map((b) => ({ teamId: b.team_id, seed: b.rank }));
  if (!breakEntries.length) throw new Error("Generate the break first");
  const prelims = s.rounds.filter((r) => r.stage === "prelim");
  if (prelims.some((r) => r.status !== "confirmed")) throw new Error("Confirm all preliminary rounds first");
  const { results, pendingRound } = elimHistory(s);
  if (pendingRound) throw new Error(`Finish ${pendingRound.name} first`);

  const plan = planElimRound(s.format, breakEntries, results, s.config.elims.higherSeedSide);
  if (plan.done) return { done: true, champion: plan.champion, warnings: [] };

  const seq = Math.max(0, ...s.rounds.map((r) => r.seq)) + 1;
  const abbr = plan.name.split(" ").map((w) => w[0]).join("").toUpperCase();
  const { data: round, error } = await db
    .from("rounds")
    .insert({ tournament_id: tournamentId, seq, name: plan.name, abbreviation: abbr, stage: "elim", draw_method: "elim", break_category: "open" })
    .select("*")
    .single<RoundRow>();
  if (error) throw new Error(error.message);

  const debates: DrawDebate[] = plan.debates.map((d, i) => ({
    roomRank: i + 1,
    bracket: 0,
    roomId: null,
    teams: d.teams.map((t) => ({ teamId: t.teamId, side: t.side })),
    adjudicators: [],
  }));
  const rooms = assignRooms(debates, toRoomInfo(s));
  const teams = toTeamInfo(s);
  const alloc = allocateAdjudicators({
    debates: rooms.debates,
    adjudicators: toAdjInfo(s),
    teams,
    conflicts: toConflicts(s),
    history: historyBefore(s, seq, "all"),
    panelSize: Math.max(...s.config.votingPanelSizes),
    avoidRepeat: false,
  });
  await saveDraw(db, round.id, alloc.debates, plan.debates.map((d) => d.slot), "draw.generate");
  const s2 = await loadState(db, tournamentId);
  return { round, warnings: [...rooms.warnings, ...alloc.warnings, ...checkDraw(s2, round, alloc.debates)] };
}
