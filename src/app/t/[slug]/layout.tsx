import Link from "next/link";
import type { ReactNode } from "react";
import { getPublicState } from "@/lib/services/public-cache";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  return { title: { default: s.tournament.name, template: `%s · ${s.tournament.name}` } };
}

export default async function PublicLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await getPublicState(slug);
  const base = `/t/${slug}`;
  const links: [string, string][] = [
    [base, "Home"], [`${base}/draw`, "Draw"], [`${base}/motions`, "Motions"],
    [`${base}/standings`, "Standings"], [`${base}/speakers`, "Speakers"],
  ];
  if (s.breakEntries.length) links.push([`${base}/break`, "Break"]);
  return (
    <div className="min-h-screen">
      <header className="border-b bg-white">
        <div className="mx-auto max-w-5xl px-4 py-3">
          <Link href={base} className="text-lg font-semibold">{s.tournament.name}</Link>
          <nav className="mt-2 flex gap-4 overflow-x-auto text-sm">
            {links.map(([href, label]) => <Link key={href} href={href} className="whitespace-nowrap text-slate-600 hover:text-slate-900">{label}</Link>)}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
