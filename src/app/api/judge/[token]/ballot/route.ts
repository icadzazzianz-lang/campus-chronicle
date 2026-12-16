import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServiceClient } from "@/lib/db/client-service";
import { submitJudgeBallot } from "@/lib/services/ballots";

export const dynamic = "force-dynamic";

const side = z.enum(["gov", "opp", "og", "oo", "cg", "co", "prop"]);
const body = z.object({
  debateId: z.string().uuid(),
  clientSubmissionId: z.string().uuid(),
  winnerSide: side.nullable().optional(),
  ranks: z.record(side, z.number().int().min(1).max(4)).nullable().optional(),
  feedback: z.string().max(4000).nullable().optional(),
  scores: z.array(z.object({
    side,
    position: z.number().int().min(1).max(10),
    isReply: z.boolean(),
    speakerId: z.string().uuid().nullable(),
    score: z.number().finite().nullable(),
    iron: z.boolean().optional(),
  })).max(40),
});

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let parsed;
  try {
    parsed = body.safeParse(await req.json());
  } catch {
    return NextResponse.json({ message: "Malformed request" }, { status: 400 });
  }
  if (!parsed.success) return NextResponse.json({ message: "Malformed ballot", detail: parsed.error.flatten() }, { status: 400 });
  try {
    const res = await submitJudgeBallot(createSupabaseServiceClient(), token, parsed.data);
    if (res.ok) return NextResponse.json(res);
    return NextResponse.json(res, { status: res.status });
  } catch (e) {
    console.error("ballot submit failed", e);
    return NextResponse.json({ ok: false, message: "The server could not save the ballot. Your scores are kept on this phone; try again." }, { status: 500 });
  }
}
