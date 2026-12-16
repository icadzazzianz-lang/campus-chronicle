import { getPublicState } from "@/lib/services/public-cache";

export const metadata = { title: "Motions" };

export default async function Motions({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const rounds = [...s.rounds].sort((a, b) => a.seq - b.seq);
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Motions</h1>
      {rounds.map((r) => {
        const ms = s.motions.filter((m) => m.round_id === r.id);
        if (!ms.length) return null;
        return (
          <div key={r.id} className="rounded-lg border bg-white p-4">
            <p className="text-sm font-medium text-slate-500">{r.name}</p>
            {ms.map((m) => (
              <div key={m.id} className="mt-1">
                {m.info_slide && <p className="whitespace-pre-wrap text-sm text-slate-600">{m.info_slide}</p>}
                <p className="font-medium">{m.text}</p>
              </div>
            ))}
          </div>
        );
      })}
      {s.motions.length === 0 && <p className="text-slate-600">No motions released yet.</p>}
    </div>
  );
}
