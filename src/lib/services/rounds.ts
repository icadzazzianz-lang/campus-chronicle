/**
 * Round flow: draft → released → motion released → debating → ballots in →
 * confirmed → next round's draft generated automatically.
 */
import type { Db } from "./state";
import { debatesOf, loadState, roundById, teamStandings } from "./state";
import { checkDraw, createPrelimRound, generatePrelimDraw, stateDrawToEngine } from "./draw";
import { evaluateDebate, refreshRound } from "./results";
import { transition, type RoundAction } from "@/lib/engine/rounds/state-machine";
import { computeBreak } from "@/lib/engine/elim/bracket";

export class RoundError extends Error {}

export interface AdvanceResult {
  status: string;
  /** Set when confirming a prelim created the next round's draft. */
  nextRoundId?: string;
  messages: string[];
}

export async function advanceRound(db: Db, tournamentId: string, roundId: string, action: RoundAction): Promise<AdvanceResult> {
  const s = await loadState(db, tournamentId);
  const round = roundById(s, roundId);
  if (!round) throw new RoundError("Round not found");
  const to = transition(round.status, action);
  const messages: string[] = [];

  if (action === "release_draw") {
    const debates = stateDrawToEngine(s, roundId);
    if (!debates.length) throw new RoundError("The draw is empty. Generate it first.");
    const errors = checkDraw(s, round, debates).filter((w) => w.severity === "error");
    if (errors.length) throw new RoundError(`Fix these before releasing: ${errors.map((e) => e.message).join("; ")}`);
  }
  if (action === "release_motion") {
    if (!s.motions.some((m) => m.round_id === roundId)) throw new RoundError("Enter the motion first.");
  }
  if (action === "confirm_results") {
    const { outcomes } = await refreshRound(db, tournamentId, roundId);
    const open = outcomes.filter((o) => o.status !== "submitted");
    if (open.length) {
      const rooms = new Map(s.rooms.map((r) => [r.id, r.name]));
      const names = open.map((o) => {
        const d = s.debates.find((x) => x.id === o.debateId)!;
        return `${rooms.get(d.room_id ?? "") ?? `Debate ${d.room_rank}`} (${o.status})`;
      });
      throw new RoundError(`Not every room is ready: ${names.join(", ")}`);
    }
  }
  if (action === "reopen") {
    // Later prelims were drawn from these results; warn but allow.
    const later = s.rounds.filter((r) => r.seq > round.seq && r.status !== "draft");
    if (later.length) messages.push(`${later.map((r) => r.name).join(", ")} already used these results for its draw; that draw will not change.`);
  }

  const { error } = await db.rpc("round_transition", { p_round: roundId, p_from: round.status, p_to: to, p_action: `round.${action}` });
  if (error) throw new RoundError(error.message);

  if (action === "reopen") await refreshRound(db, tournamentId, roundId);

  let nextRoundId: string | undefined;
  if (action === "confirm_results" && round.stage === "prelim" && round.seq < s.config.prelimRounds) {
    const s2 = await loadState(db, tournamentId);
    if (!s2.rounds.some((r) => r.seq === round.seq + 1)) {
      const next = await createPrelimRound(db, s2, round.seq + 1);
      const draw = await generatePrelimDraw(db, tournamentId, next.id);
      nextRoundId = next.id;
      messages.push(`${next.name} draft draw generated${draw.warnings.length ? ` with ${draw.warnings.length} warning(s)` : ""}.`);
    }
  }
  if (action === "confirm_results" && round.stage === "prelim" && round.seq === s.config.prelimRounds) {
    messages.push("All preliminary rounds are done. Generate the break next.");
  }
  return { status: to, nextRoundId, messages };
}

export async function setMotion(db: Db, tournamentId: string, roundId: string, text: string, infoSlide: string | null) {
  const s = await loadState(db, tournamentId);
  const round = roundById(s, roundId);
  if (!round) throw new RoundError("Round not found");
  if (round.status === "confirmed") throw new RoundError("This round is confirmed.");
  const existing = s.motions.find((m) => m.round_id === roundId && m.seq === 1);
  const res = existing
    ? await db.from("motions").update({ text, info_slide: infoSlide }).eq("id", existing.id)
    : await db.from("motions").insert({ round_id: roundId, seq: 1, text, info_slide: infoSlide });
  if (res.error) throw new RoundError(res.error.message);
  await db.from("audit_log").insert({
    tournament_id: tournamentId, action: "motion.save", entity_type: "round", entity_id: roundId,
    before: existing ? { text: existing.text } : null, after: { text, info_slide: infoSlide },
  });
}

/** Creates round 1 with its draft draw. */
export async function startTournament(db: Db, tournamentId: string) {
  const s = await loadState(db, tournamentId);
  if (s.rounds.length) throw new RoundError("Round 1 already exists.");
  const round = await createPrelimRound(db, s, 1);
  const draw = await generatePrelimDraw(db, tournamentId, round.id);
  return { round, draw };
}

/** Top N teams by prelim standings, stored as the open break. */
export async function generateBreak(db: Db, tournamentId: string) {
  const s = await loadState(db, tournamentId);
  const prelims = s.rounds.filter((r) => r.stage === "prelim");
  if (prelims.length < s.config.prelimRounds || prelims.some((r) => r.status !== "confirmed")) {
    throw new RoundError(`Confirm all ${s.config.prelimRounds} preliminary rounds first.`);
  }
  if (s.rounds.some((r) => r.stage === "elim")) throw new RoundError("Elimination rounds have started; the break is locked.");
  const standings = teamStandings(s, { confirmedOnly: true });
  const { entries, tieAtCut } = computeBreak(standings, Math.min(s.config.breakSize, standings.length));
  const { error } = await db.rpc("save_break", {
    p_tournament: tournamentId,
    p_category: "open",
    p_entries: entries.map((e) => ({ team_id: e.teamId, rank: e.seed, remark: null })),
  });
  if (error) throw new RoundError(error.message);
  return { entries, tieAtCut };
}

/** Status board for the admin dashboard. */
export async function roundBoard(db: Db, tournamentId: string, roundId: string) {
  const s = await loadState(db, tournamentId);
  const round = roundById(s, roundId);
  if (!round) throw new RoundError("Round not found");
  return { s, round, outcomes: debatesOf(s, roundId).map((d) => ({ debate: d, ...evaluateDebate(s, d, round) })) };
}
