import { NextResponse } from "next/server";
import { createSupabaseServiceClient } from "@/lib/db/client-service";
import { getJudgeAssignment } from "@/lib/services/ballots";

export const dynamic = "force-dynamic";

/** Current assignment for a judge's private link (used to refresh the page). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const a = await getJudgeAssignment(createSupabaseServiceClient(), token);
  if (!a) return NextResponse.json({ message: "This judge link is not valid." }, { status: 404 });
  return NextResponse.json(a, { headers: { "cache-control": "no-store" } });
}
