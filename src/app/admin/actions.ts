"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/services/auth";
import { parseTournamentConfig } from "@/lib/engine/config";
import type { FormatId } from "@/lib/engine/formats";

export interface CreateTournamentState {
  error?: string;
}

export async function createTournament(_prev: CreateTournamentState, form: FormData): Promise<CreateTournamentState> {
  const { supabase } = await requireUser();
  const name = String(form.get("name") ?? "").trim();
  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  const format = String(form.get("format") ?? "ap") as FormatId;
  if (!name) return { error: "Name is required." };
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) return { error: "Short name may contain only lowercase letters, numbers and dashes (2–63 characters)." };
  if (!["ap", "bp", "wsdc"].includes(format)) return { error: "Unknown format." };

  const config = parseTournamentConfig(format, {});
  // No .select(): the creator becomes a member in an AFTER trigger.
  const { error } = await supabase.from("tournaments").insert({ name, slug, format, config });
  if (error) {
    return { error: error.code === "23505" ? `The short name "${slug}" is taken.` : error.message };
  }
  redirect(`/admin/t/${slug}`);
}

export async function signOut() {
  const { supabase } = await requireUser();
  await supabase.auth.signOut();
  redirect("/admin/login");
}
