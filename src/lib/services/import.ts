import "server-only";
import type { AdminContext } from "./auth";
import type { AdjudicatorRow, ConflictRow, InstitutionRow, RoomRow, TeamRow } from "@/lib/db/types";
import { planImport, type ExistingData, type ImportKind, type ImportPlan } from "@/lib/csv/import";

const MAX_BYTES = 2_000_000;

export async function loadExisting(ctx: AdminContext): Promise<ExistingData> {
  const t = ctx.tournament.id;
  const db = ctx.supabase;
  const [inst, teams, adjs, rooms, conflicts] = await Promise.all([
    db.from("institutions").select("id,name,code").eq("tournament_id", t).returns<InstitutionRow[]>(),
    db.from("teams").select("id,name").eq("tournament_id", t).returns<TeamRow[]>(),
    db.from("adjudicators").select("id,name,institution_id").eq("tournament_id", t).returns<AdjudicatorRow[]>(),
    db.from("rooms").select("id,name").eq("tournament_id", t).returns<RoomRow[]>(),
    db.from("conflicts").select("*").eq("tournament_id", t).returns<ConflictRow[]>(),
  ]);
  for (const r of [inst, teams, adjs, rooms, conflicts]) if (r.error) throw new Error(r.error.message);

  const instCode = new Map(inst.data!.map((i) => [i.id, i.code]));
  const teamName = new Map(teams.data!.map((x) => [x.id, x.name]));
  const adjName = new Map(adjs.data!.map((x) => [x.id, x.name]));
  return {
    institutions: inst.data!.map((i) => ({ name: i.name, code: i.code })),
    teams: teams.data!.map((x) => ({ name: x.name })),
    adjudicators: adjs.data!.map((a) => ({ name: a.name, institutionCode: a.institution_id ? instCode.get(a.institution_id) ?? null : null })),
    rooms: rooms.data!.map((r) => ({ name: r.name })),
    conflicts: conflicts.data!.map((c) => ({
      judge: adjName.get(c.adjudicator_id) ?? "",
      type: c.team_id ? "team" : c.institution_id ? "institution" : "judge",
      target: c.team_id
        ? teamName.get(c.team_id) ?? ""
        : c.institution_id
          ? instCode.get(c.institution_id) ?? ""
          : adjName.get(c.other_adjudicator_id!) ?? "",
    })),
  };
}

export async function previewImport(ctx: AdminContext, kind: ImportKind, csv: string): Promise<ImportPlan> {
  if (csv.length > MAX_BYTES) {
    return {
      kind, warnings: [], preview: [], summary: "",
      payload: { institutions: [], teams: [], adjudicators: [], rooms: [], conflicts: [] },
      errors: [{ line: null, message: "File is larger than 2 MB" }],
    };
  }
  return planImport(kind, csv, await loadExisting(ctx), ctx.format);
}

export type ApplyResult =
  | { ok: true; counts: Record<string, number> }
  | { ok: false; plan?: ImportPlan; message: string };

/** Re-validates against the current database state, then applies atomically. */
export async function applyImport(ctx: AdminContext, kind: ImportKind, csv: string): Promise<ApplyResult> {
  const plan = await previewImport(ctx, kind, csv);
  if (plan.errors.length) return { ok: false, plan, message: "The file has errors; nothing was imported." };
  const { data, error } = await ctx.supabase.rpc("apply_import", {
    p_tournament: ctx.tournament.id,
    p_kind: kind,
    p_payload: plan.payload,
  });
  if (error) return { ok: false, message: `Import failed, nothing was saved: ${error.message}` };
  return { ok: true, counts: data as Record<string, number> };
}
