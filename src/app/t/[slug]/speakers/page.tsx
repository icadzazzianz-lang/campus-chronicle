import { getPublicState } from "@/lib/services/public-cache";
import { speakerTab } from "@/lib/services/tables";
import { FilterTable } from "@/components/FilterTable";

export const metadata = { title: "Speakers" };

export default async function Speakers({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h1 className="text-xl font-semibold">Speaker tab</h1>
        <FilterTable table={speakerTab(s)} placeholder="Search speaker or team…" />
      </section>
      {s.format.hasReply && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Reply speeches</h2>
          <FilterTable table={speakerTab(s, true)} placeholder="Search speaker or team…" />
        </section>
      )}
    </div>
  );
}
