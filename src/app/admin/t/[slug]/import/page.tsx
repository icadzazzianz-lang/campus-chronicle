import { requireTournament } from "@/lib/services/auth";
import { ImportClient } from "./ImportClient";

export const metadata = { title: "Import" };

export default async function ImportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { role, format } = await requireTournament(slug);
  if (role !== "tab_director") return <p>Only tab directors can import data.</p>;
  return <ImportClient slug={slug} speakersPerTeam={format.speakersPerTeam} />;
}
