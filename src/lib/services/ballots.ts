/**
 * Ballot flows: what a judge sees, judge submission, admin entry/edit.
 */
import type { Db, TournamentState } from "./state";
import { loadState, toTeamInfo } from "./state";
import { refreshRound } from "./results";
import { validateBallot, type BallotInput, type BallotIssue } from "@/lib/engine/ballot/validate";
import { acceptsBallots } from "@/lib/engine/rounds/state-machine";
import type { Side } from "@/lib/engine/formats";
import type { AdjudicatorRow, RoundRow } from "@/lib/db/types";

export interface JudgeAssignment {
  tournament: { name: string; slug: string; format: string };
  judge: { id: string; name: string };
  round: { id: string; name: string; status: RoundRow["status"]; stage: RoundRow["stage"] } | null;
  debate: {
    id: string;
    roomName: string | null;
    role: "chair" | "panellist" | "trainee";
    panel: { name: string; role: string }[];
    teams: { side: Side; sideLabel: string; teamId: string; teamName: string; speakers: { id: string; name: string }[] }[];
  } | null;
  motions: { text: string; infoSlide: string | null }[];
  /** The judge's own submitted ballot, if any (locked). */
  submitted: { submittedAt: string; winnerSide: Side | null; ranks: Partial<Record<Side, number>> | null; totals: Partial<Record<Side, number>> } | null;
  canSubmit: boolean;
  reason: string | null;
  rules: {
    format: string;
    speakerScore: { min: number; max: number; step: number };
    replyScore: { min: number; max: number; step: number };
    allowLowPointWins: boolean;
    speakersPerTeam: number;
    positionLabels: string[];
    hasReply: boolean;
    replyEligiblePositions: number[];
    resultType: "winner" | "ranks";
    resultOnly: boolean;
  };
}

export async function findJudge(db: Db, token: string): Promise<AdjudicatorRow | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data } = await db.from("adjudicators").select("*").eq("access_token", token).eq("active", true).maybeSingle<AdjudicatorRow>();
  return data ?? null;
}

/** The judge's current assignment: latest released round they sit in. */
export function assignmentFromState(s: TournamentState, judge: AdjudicatorRow): JudgeAssignment {
  const rounds = [...s.rounds].filter((r) => r.status !== "draft").sort((a, b) => b.seq - a.seq);
  const seat = rounds
    .map((r) => ({ r, d: s.debates.find((d) => d.round_id === r.id && d.adjudicators.some((a) => a.adjudicator_id === judge.id)) }))
    .find((x) => x.d);
  const latest = rounds[0] ?? null;
  const resultOnly = (seat?.r ?? latest)?.stage === "elim" && !s.config.elims.recordSpeakerScores;
  const rules: JudgeAssignment["rules"] = {
    format: s.format.name,
    speakerScore: s.config.speakerScore,
    replyScore: s.config.replyScore,
    allowLowPointWins: s.config.allowLowPointWins,
    speakersPerTeam: s.format.speakersPerTeam,
    positionLabels: [...s.format.positionLabels],
    hasReply: s.format.hasReply,
    replyEligiblePositions: [...s.format.replyEligiblePositions],
    resultType: s.format.resultType,
    resultOnly,
  };
  const base = {
    tournament: { name: s.tournament.name, slug: s.tournament.slug, format: s.tournament.format },
    judge: { id: judge.id, name: judge.name },
    rules,
  };
  // Only show a room from the newest released round; older rounds are history.
  if (!seat || !latest || seat.r.id !== latest.id) {
    return { ...base, round: latest ? { id: latest.id, name: latest.name, status: latest.status, stage: latest.stage } : null, debate: null, motions: [], submitted: null, canSubmit: false, reason: latest ? `You are not judging in ${latest.name}.` : "No round has been released yet." };
  }
  const { r, d } = seat as { r: RoundRow; d: NonNullable<typeof seat.d> };
  const teamById = new Map(s.teams.map((t) => [t.id, t]));
  const adjById = new Map(s.adjudicators.map((a) => [a.id, a]));
  const myRole = d.adjudicators.find((a) => a.adjudicator_id === judge.id)!.role;
  const mine = s.ballots.find((b) => b.debate_id === d.id && b.adjudicator_id === judge.id && b.status === "active");
  const totals: Partial<Record<Side, number>> = {};
  for (const sc of mine?.scores ?? []) totals[sc.side] = (totals[sc.side] ?? 0) + sc.score;
  const motionsPublic = r.status !== "released";

  let reason: string | null = null;
  if (mine) reason = "Your ballot has been submitted and is locked. Ask the tab room if something needs to change.";
  else if (!acceptsBallots(r.status) && r.status !== "confirmed") reason = "Ballots open when the motion is released.";
  else if (r.status === "confirmed") reason = "Results for this round are already confirmed. A ballot sent now will be flagged for the tab room.";

  return {
    ...base,
    round: { id: r.id, name: r.name, status: r.status, stage: r.stage },
    debate: {
      id: d.id,
      roomName: s.rooms.find((x) => x.id === d.room_id)?.name ?? null,
      role: myRole,
      panel: d.adjudicators
        .map((a) => ({ name: adjById.get(a.adjudicator_id)?.name ?? "?", role: a.role }))
        .sort((a, b) => ["chair", "panellist", "trainee"].indexOf(a.role) - ["chair", "panellist", "trainee"].indexOf(b.role)),
      teams: s.format.sides
        .map((side) => d.teams.find((t) => t.side === side))
        .filter((t): t is NonNullable<typeof t> => !!t)
        .map((t) => {
          const team = teamById.get(t.team_id)!;
          return {
            side: t.side,
            sideLabel: s.format.sideLabels[t.side] ?? t.side,
            teamId: team.id,
            teamName: team.name,
            speakers: [...team.speakers].sort((a, b) => a.order_hint - b.order_hint).map((sp) => ({ id: sp.id, name: sp.name })),
          };
        }),
    },
    motions: motionsPublic ? s.motions.filter((m) => m.round_id === r.id).map((m) => ({ text: m.text, infoSlide: m.info_slide })) : [],
    submitted: mine ? { submittedAt: mine.submitted_at, winnerSide: mine.winner_side, ranks: mine.ranks, totals } : null,
    canSubmit: !mine && (acceptsBallots(r.status) || r.status === "confirmed"),
    reason,
  };
}

export async function getJudgeAssignment(db: Db, token: string): Promise<JudgeAssignment | null> {
  const judge = await findJudge(db, token);
  if (!judge) return null;
  const s = await loadState(db, judge.tournament_id);
  return assignmentFromState(s, judge);
}

export interface SubmitBallotRequest extends BallotInput {
  debateId: string;
  clientSubmissionId: string;
  feedback?: string | null;
}

export type SubmitResult =
  | { ok: true; duplicate: boolean; late: boolean }
  | { ok: false; issues?: BallotIssue[]; message: string; status: number };

function ballotContext(s: TournamentState, debateId: string) {
  const d = s.debates.find((x) => x.id === debateId);
  if (!d) return null;
  const round = s.rounds.find((r) => r.id === d.round_id)!;
  const teams = new Map(toTeamInfo(s).map((t) => [t.id, t]));
  return {
    debate: d,
    round,
    ctx: {
      format: s.format,
      config: s.config,
      teams: d.teams.map((t) => ({ side: t.side, teamId: t.team_id, speakerIds: teams.get(t.team_id)?.speakerIds ?? [] })),
      resultOnly: round.stage === "elim" && !s.config.elims.recordSpeakerScores,
    },
  };
}

function scoresPayload(input: BallotInput) {
  return input.scores
    .filter((x) => x.speakerId && x.score !== null)
    .map((x) => ({ side: x.side, position: x.position, is_reply: x.isReply, speaker_id: x.speakerId, score: x.score }));
}

/** Judge submission: validate in TS, then the atomic, idempotent DB function. */
export async function submitJudgeBallot(serviceDb: Db, token: string, req: SubmitBallotRequest): Promise<SubmitResult> {
  const judge = await findJudge(serviceDb, token);
  if (!judge) return { ok: false, status: 401, message: "This judge link is not valid. Ask the tab room for your link." };
  if (!/^[0-9a-f-]{36}$/i.test(req.clientSubmissionId)) return { ok: false, status: 400, message: "Bad submission id" };
  const s = await loadState(serviceDb, judge.tournament_id);
  const bc = ballotContext(s, req.debateId);
  if (!bc) return { ok: false, status: 404, message: "Debate not found" };

  // A retry of something already stored succeeds without re-validating.
  const prior = s.ballots.find((b) => b.client_submission_id === req.clientSubmissionId);
  if (prior && prior.adjudicator_id === judge.id) return { ok: true, duplicate: true, late: false };

  const { issues } = validateBallot(req, bc.ctx);
  if (issues.length) return { ok: false, status: 422, issues, message: "Please fix the highlighted fields." };

  const { data, error } = await serviceDb.rpc("judge_submit_ballot", {
    p_token: token,
    p_debate: req.debateId,
    p_client_submission_id: req.clientSubmissionId,
    p_winner_side: s.format.resultType === "winner" ? req.winnerSide : null,
    p_ranks: s.format.resultType === "ranks" ? req.ranks : null,
    p_feedback: (req.feedback ?? "").slice(0, 4000),
    p_scores: bc.ctx.resultOnly ? [] : scoresPayload(req),
  });
  if (error) {
    const status = error.code === "23505" ? 409 : error.code === "42501" || error.code === "28000" ? 403 : error.code === "55000" ? 409 : 500;
    return { ok: false, status, message: error.message };
  }
  const res = data as { duplicate: boolean; late: boolean };
  if (!res.late) await refreshRound(serviceDb, judge.tournament_id, bc.round.id);
  return { ok: true, duplicate: res.duplicate, late: res.late };
}

/** Admin entry or edit of a ballot (judge's, or a consensus override when adjudicatorId is null). */
export async function adminSaveBallot(
  db: Db,
  tournamentId: string,
  req: BallotInput & { debateId: string; adjudicatorId: string | null; feedback?: string | null; reason?: string | null },
): Promise<{ ok: true } | { ok: false; issues?: BallotIssue[]; message: string }> {
  const s = await loadState(db, tournamentId);
  const bc = ballotContext(s, req.debateId);
  if (!bc) return { ok: false, message: "Debate not found" };
  const { issues } = validateBallot(req, bc.ctx);
  if (issues.length) return { ok: false, issues, message: "Please fix the highlighted fields." };
  const { error } = await db.rpc("admin_save_ballot", {
    p_debate: req.debateId,
    p_adjudicator: req.adjudicatorId,
    p_winner_side: s.format.resultType === "winner" ? req.winnerSide : null,
    p_ranks: s.format.resultType === "ranks" ? req.ranks : null,
    p_feedback: req.feedback ?? null,
    p_scores: bc.ctx.resultOnly ? [] : scoresPayload(req),
    p_reason: req.reason ?? null,
  });
  if (error) return { ok: false, message: error.message };
  await refreshRound(db, tournamentId, bc.round.id);
  return { ok: true };
}

export async function adminDiscardBallot(db: Db, tournamentId: string, ballotId: string, reason: string) {
  const s = await loadState(db, tournamentId);
  const b = s.ballots.find((x) => x.id === ballotId);
  if (!b) throw new Error("Ballot not found");
  const { error } = await db.rpc("admin_discard_ballot", { p_ballot: ballotId, p_reason: reason });
  if (error) throw new Error(error.message);
  const d = s.debates.find((x) => x.id === b.debate_id)!;
  await refreshRound(db, tournamentId, d.round_id);
}
