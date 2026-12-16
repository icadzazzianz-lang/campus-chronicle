import { notFound } from "next/navigation";
import { getPublicState } from "@/lib/services/public-cache";
import { DrawView } from "../DrawView";

export const metadata = { title: "Draw" };

export default async function RoundDraw({ params }: { params: Promise<{ slug: string; seq: string }> }) {
  const { slug, seq } = await params;
  const s = await getPublicState(slug);
  const round = s.rounds.find((r) => r.seq === Number(seq));
  if (!round) notFound();
  return <DrawView s={s} roundId={round.id} slug={slug} />;
}
