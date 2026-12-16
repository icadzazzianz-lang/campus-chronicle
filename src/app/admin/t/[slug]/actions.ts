"use server";
/**
 * Server actions for the tab room. Every action re-checks membership/role;
 * the database re-checks again (RLS + function guards).
 */
import { revalidatePath } from "next/cache";
import { requireTournament } from "@/lib/services/auth";
import { advanceRound, generateBreak, setMotion, startTournament } from "@/lib/services/rounds";
import { createNextElimRound, generatePrelimDraw, saveDraw, checkDraw } from "@/lib/services/draw";
import { adminDiscardBallot, adminSaveBallot } from "@/lib/services/ballots";
import { refreshRound } from "@/lib/services/results";
import { loadState, roundById } from "@/lib/services/state";
import { safeParseTournamentConfig } from "@/lib/engine/config";
import type { RoundAction } from "@/lib/engine/rounds/state-machine";
import type { DrawDebate, DrawWarning } from "@/lib/engine/types";
import type { BallotInput, BallotIssue } from "@/lib/engine/ballot/validate";
import { createSupabaseServiceClient } from "@/lib/db/client-service";
import { randomBytes } from "node:crypto";

export interface ActionResult {
  ok: boolean;
  message?: string;
  warnings?: DrawWarning[];
  issues?: BallotIssue[];
}

const fail = (e: unknown): ActionResult => ({ ok: false, message: e instanceof Error ? e.message : String(e) });
const touch = (slug: string) => revalidatePath(`/admin/t/${slug}`, "layout");

export async function startTournamentAction(slug: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const { draw } = await startTournament(ctx.supabase, ctx.tournament.id);
    touch(slug);
    return { ok: true, message: "Round 1 draft draw generated.", warnings: draw.warnings };
  } catch (e) {
    return fail(e);
  }
}

export async function advanceRoundAction(slug: string, roundId: string, action: RoundAction): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const res = await advanceRound(ctx.supabase, ctx.tournament.id, roundId, action);
    touch(slug);
    return { ok: true, message: res.messages.join(" ") || "Done." };
  } catch (e) {
    return fail(e);
  }
}

export async function setMotionAction(slug: string, roundId: string, text: string, infoSlide: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    if (!text.trim()) return { ok: false, message: "Enter the motion text." };
    await setMotion(ctx.supabase, ctx.tournament.id, roundId, text.trim(), infoSlide.trim() || null);
    touch(slug);
    return { ok: true, message: "Motion saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function regenerateDrawAction(slug: string, roundId: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const draw = await generatePrelimDraw(ctx.supabase, ctx.tournament.id, roundId, String(Date.now()));
    touch(slug);
    return { ok: draw.debates.length > 0, message: draw.debates.length ? "New draw generated." : "Could not generate a draw.", warnings: draw.warnings };
  } catch (e) {
    return fail(e);
  }
}

export async function checkDrawAction(slug: string, roundId: string, debates: DrawDebate[]): Promise<DrawWarning[]> {
  const ctx = await requireTournament(slug);
  const s = await loadState(ctx.supabase, ctx.tournament.id);
  const round = roundById(s, roundId);
  if (!round) return [];
  return checkDraw(s, round, debates);
}

export async function saveDrawAction(slug: string, roundId: string, debates: DrawDebate[]): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const s = await loadState(ctx.supabase, ctx.tournament.id);
    const round = roundById(s, roundId);
    if (!round) return { ok: false, message: "Round not found" };
    const slots = round.stage === "elim"
      ? debates.map((d) => s.debates.find((x) => x.round_id === roundId && x.room_rank === d.roomRank)?.elim_slot ?? null)
      : undefined;
    await saveDraw(ctx.supabase, roundId, debates.map((d, i) => ({ ...d, roomRank: i + 1 })), slots, "draw.edit");
    touch(slug);
    return { ok: true, message: "Draw saved.", warnings: checkDraw(await loadState(ctx.supabase, ctx.tournament.id), round, debates) };
  } catch (e) {
    return fail(e);
  }
}

export async function adminBallotAction(
  slug: string,
  req: BallotInput & { debateId: string; adjudicatorId: string | null; feedback?: string | null; reason?: string | null },
): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug);
    const res = await adminSaveBallot(ctx.supabase, ctx.tournament.id, req);
    touch(slug);
    return res.ok ? { ok: true, message: "Ballot saved." } : { ok: false, message: res.message, issues: res.issues };
  } catch (e) {
    return fail(e);
  }
}

export async function discardBallotAction(slug: string, ballotId: string, reason: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    await adminDiscardBallot(ctx.supabase, ctx.tournament.id, ballotId, reason);
    touch(slug);
    return { ok: true, message: "Ballot discarded." };
  } catch (e) {
    return fail(e);
  }
}

export async function recomputeAction(slug: string, roundId: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug);
    await refreshRound(ctx.supabase, ctx.tournament.id, roundId);
    touch(slug);
    return { ok: true, message: "Results recalculated." };
  } catch (e) {
    return fail(e);
  }
}

export async function generateBreakAction(slug: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const res = await generateBreak(ctx.supabase, ctx.tournament.id);
    touch(slug);
    return { ok: true, message: `${res.entries.length} teams break.${res.tieAtCut ? " Warning: teams are tied on every tiebreaker at the cut — check the break." : ""}` };
  } catch (e) {
    return fail(e);
  }
}

export async function nextElimAction(slug: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const res = await createNextElimRound(ctx.supabase, ctx.tournament.id);
    touch(slug);
    if (res.done) {
      const s = await loadState(ctx.supabase, ctx.tournament.id);
      return { ok: true, message: `Tournament complete. Champion: ${s.teams.find((t) => t.id === res.champion)?.name ?? "?"}` };
    }
    return { ok: true, message: `${res.round!.name} draft draw generated.`, warnings: res.warnings };
  } catch (e) {
    return fail(e);
  }
}

export async function saveSettingsAction(slug: string, raw: unknown): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const parsed = safeParseTournamentConfig(ctx.tournament.format, raw);
    if (!parsed.success) {
      return { ok: false, message: parsed.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("; ") };
    }
    const { error } = await ctx.supabase.from("tournaments").update({ config: parsed.data }).eq("id", ctx.tournament.id);
    if (error) return { ok: false, message: error.message };
    // Keep silent flags of draft rounds in step with the setting.
    for (const r of (await loadState(ctx.supabase, ctx.tournament.id)).rounds) {
      const silent = parsed.data.silentRounds.includes(r.seq) && r.stage === "prelim";
      if (r.is_silent !== silent && r.status !== "confirmed") await ctx.supabase.from("rounds").update({ is_silent: silent }).eq("id", r.id);
    }
    await ctx.supabase.from("audit_log").insert({
      tournament_id: ctx.tournament.id, action: "settings.save", entity_type: "tournament", entity_id: ctx.tournament.id,
      before: ctx.tournament.config as object, after: parsed.data,
    });
    touch(slug);
    return { ok: true, message: "Settings saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function revealSilentAction(slug: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const { error } = await ctx.supabase.from("rounds").update({ results_revealed_at: new Date().toISOString() })
      .eq("tournament_id", ctx.tournament.id).eq("is_silent", true).is("results_revealed_at", null);
    if (error) return { ok: false, message: error.message };
    await ctx.supabase.from("audit_log").insert({ tournament_id: ctx.tournament.id, action: "rounds.reveal_silent", entity_type: "tournament" });
    touch(slug);
    return { ok: true, message: "Silent round results are now public." };
  } catch (e) {
    return fail(e);
  }
}

export async function updateJudgeAction(slug: string, judgeId: string, patch: { rating?: number; active?: boolean }): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    if (patch.rating !== undefined && !(patch.rating >= 0 && patch.rating <= 10)) return { ok: false, message: "Rating must be 0–10." };
    const { error } = await ctx.supabase.from("adjudicators").update(patch).eq("id", judgeId).eq("tournament_id", ctx.tournament.id);
    if (error) return { ok: false, message: error.message };
    await ctx.supabase.from("audit_log").insert({ tournament_id: ctx.tournament.id, action: "judge.update", entity_type: "adjudicator", entity_id: judgeId, after: patch });
    touch(slug);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function updateTeamAction(slug: string, teamId: string, patch: { active?: boolean; is_swing?: boolean }): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const { error } = await ctx.supabase.from("teams").update(patch).eq("id", teamId).eq("tournament_id", ctx.tournament.id);
    if (error) return { ok: false, message: error.message };
    await ctx.supabase.from("audit_log").insert({ tournament_id: ctx.tournament.id, action: "team.update", entity_type: "team", entity_id: teamId, after: patch });
    touch(slug);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function rotateTokenAction(slug: string, judgeId: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    const token = randomBytes(32).toString("base64url");
    const { error } = await ctx.supabase.from("adjudicators")
      .update({ access_token: token, token_rotated_at: new Date().toISOString() })
      .eq("id", judgeId).eq("tournament_id", ctx.tournament.id);
    if (error) return { ok: false, message: error.message };
    await ctx.supabase.from("audit_log").insert({ tournament_id: ctx.tournament.id, action: "judge.rotate_link", entity_type: "adjudicator", entity_id: judgeId });
    touch(slug);
    return { ok: true, message: "New link created; the old one no longer works." };
  } catch (e) {
    return fail(e);
  }
}

export async function addMemberAction(slug: string, email: string, role: "tab_director" | "tab_assistant"): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    // Looking a user up by email needs the admin API (service key), after the director check above.
    const admin = createSupabaseServiceClient();
    const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
    if (error) return { ok: false, message: error.message };
    const user = data.users.find((u) => u.email?.toLowerCase() === email.trim().toLowerCase());
    if (!user) return { ok: false, message: "No account with that email yet. Create it first in Supabase → Authentication → Users → Add user (tick “Auto Confirm User”), then try again." };
    const { error: e2 } = await ctx.supabase.from("tournament_members").upsert({ tournament_id: ctx.tournament.id, user_id: user.id, role });
    if (e2) return { ok: false, message: e2.message };
    await ctx.supabase.from("audit_log").insert({ tournament_id: ctx.tournament.id, action: "member.add", entity_type: "member", entity_id: user.id, after: { email, role } });
    touch(slug);
    return { ok: true, message: `${email} added.` };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTournamentAction(slug: string, confirmName: string): Promise<ActionResult> {
  try {
    const ctx = await requireTournament(slug, "tab_director");
    if (confirmName !== ctx.tournament.name) return { ok: false, message: "Type the tournament name exactly to confirm." };
    const { error } = await ctx.supabase.from("tournaments").delete().eq("id", ctx.tournament.id);
    if (error) return { ok: false, message: error.message };
    revalidatePath("/admin");
    return { ok: true, message: "Deleted." };
  } catch (e) {
    return fail(e);
  }
}
