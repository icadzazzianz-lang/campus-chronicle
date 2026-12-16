import QRCode from "qrcode";
import { requireTournament } from "@/lib/services/auth";
import type { AdjudicatorRow } from "@/lib/db/types";
import { siteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";
export const metadata = { title: "Judge QR cards" };

/** Printable cards: one QR code per judge, opening their private ballot link. */
export default async function Cards({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { supabase, tournament } = await requireTournament(slug, "tab_director");
  const { data } = await supabase.from("adjudicators").select("*").eq("tournament_id", tournament.id).eq("active", true).order("name").returns<AdjudicatorRow[]>();
  const site = await siteUrl();
  const cards = await Promise.all((data ?? []).map(async (a) => ({
    a,
    svg: await QRCode.toString(`${site}/j/${a.access_token}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" }),
  })));
  return (
    <div>
      <p className="mb-4 text-sm text-slate-600 print:hidden">Print this page (Ctrl/Cmd + P), cut out the cards and hand one to each judge. Keep them private — anyone with a card can submit that judge&apos;s ballots.</p>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-3">
        {cards.map(({ a, svg }) => (
          <div key={a.id} className="break-inside-avoid rounded border bg-white p-3 text-center">
            <div className="mx-auto w-40" dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="mt-2 font-semibold">{a.name}</p>
            <p className="text-xs text-slate-500">{tournament.name} · scan to open your ballot</p>
          </div>
        ))}
      </div>
    </div>
  );
}
