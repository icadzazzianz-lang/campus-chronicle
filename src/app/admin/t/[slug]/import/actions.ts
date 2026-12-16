"use server";
import { revalidatePath } from "next/cache";
import { requireTournament } from "@/lib/services/auth";
import { applyImport, previewImport, type ApplyResult } from "@/lib/services/import";
import { IMPORT_KINDS, type ImportKind, type ImportPlan } from "@/lib/csv/import";

function checkKind(kind: string): ImportKind {
  if (!(IMPORT_KINDS as readonly string[]).includes(kind)) throw new Error("Unknown import type");
  return kind as ImportKind;
}

export async function previewAction(slug: string, kind: string, csv: string): Promise<ImportPlan> {
  const ctx = await requireTournament(slug, "tab_director");
  return previewImport(ctx, checkKind(kind), csv);
}

export async function applyAction(slug: string, kind: string, csv: string): Promise<ApplyResult> {
  const ctx = await requireTournament(slug, "tab_director");
  const res = await applyImport(ctx, checkKind(kind), csv);
  if (res.ok) revalidatePath(`/admin/t/${slug}`, "layout");
  return res;
}
