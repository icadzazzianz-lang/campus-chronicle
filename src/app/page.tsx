import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/db/client-server";

export const dynamic = "force-dynamic";

export default async function Home() {
  let tournaments: { slug: string; name: string }[] = [];
  let error: string | null = null;
  try {
    const supabase = await createSupabaseServerClient();
    const res = await supabase.from("public_tournaments").select("slug,name").order("name");
    if (res.error) error = res.error.message;
    tournaments = res.data ?? [];
  } catch (e) {
    error = (e as Error).message;
  }
  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-semibold">Debate Tab</h1>
      <p className="mt-1 text-slate-600">Draws, motions, standings and results.</p>
      {error && <p className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <ul className="mt-6 divide-y rounded border bg-white">
        {tournaments.map((t) => (
          <li key={t.slug}>
            <Link href={`/t/${t.slug}`} className="block px-4 py-3 hover:bg-slate-50">{t.name}</Link>
          </li>
        ))}
        {!error && tournaments.length === 0 && <li className="px-4 py-3 text-slate-500">No tournaments yet.</li>}
      </ul>
      <p className="mt-6 text-sm">
        <Link href="/admin" className="text-blue-700 underline">Tab room login</Link>
      </p>
    </main>
  );
}
