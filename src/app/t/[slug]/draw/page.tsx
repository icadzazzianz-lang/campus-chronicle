import { getPublicState } from "@/lib/services/public-cache";
import { DrawView } from "./DrawView";

export const metadata = { title: "Draw" };

export default async function LatestDraw({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const latest = [...s.rounds].sort((a, b) => b.seq - a.seq)[0];
  if (!latest) return <p className="text-slate-600">No draw has been released yet.</p>;
  return <DrawView s={s} roundId={latest.id} slug={slug} />;
}
