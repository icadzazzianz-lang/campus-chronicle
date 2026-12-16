import "server-only";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/db/client-server";
import type { MemberRole, TournamentRow } from "@/lib/db/types";
import { parseTournamentConfig, type TournamentConfig } from "@/lib/engine/config";
import { getFormat, type FormatDefinition } from "@/lib/engine/formats";

export async function requireUser() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/admin/login");
  return { supabase, user };
}

export interface AdminContext {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
  role: MemberRole;
  tournament: TournamentRow;
  config: TournamentConfig;
  format: FormatDefinition;
}

/**
 * Loads a tournament the signed-in user is a member of. RLS already hides
 * other tournaments; `minRole` additionally restricts to directors.
 */
export async function requireTournament(slug: string, minRole: MemberRole = "tab_assistant"): Promise<AdminContext> {
  const { supabase, user } = await requireUser();
  const { data: tournament } = await supabase.from("tournaments").select("*").eq("slug", slug).maybeSingle<TournamentRow>();
  if (!tournament) notFound();
  const { data: member } = await supabase
    .from("tournament_members")
    .select("role")
    .eq("tournament_id", tournament.id)
    .eq("user_id", user.id)
    .maybeSingle<{ role: MemberRole }>();
  if (!member) notFound();
  if (minRole === "tab_director" && member.role !== "tab_director") {
    throw new Error("Only a tab director can do this.");
  }
  return {
    supabase,
    userId: user.id,
    role: member.role,
    tournament,
    config: parseTournamentConfig(tournament.format, tournament.config),
    format: getFormat(tournament.format),
  };
}
