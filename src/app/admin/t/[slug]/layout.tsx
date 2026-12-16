import Link from "next/link";
import { requireTournament } from "@/lib/services/auth";

export default async function TournamentAdminLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { tournament, role, format } = await requireTournament(slug);
  const nav = [
    ["Dashboard", ""],
    ["Rounds", "/rounds"],
    ["Results", "/results"],
    ["Break", "/break"],
    ["Participants", "/participants"],
    ["Import", "/import"],
    ["Audit log", "/audit"],
    ["Settings", "/settings"],
  ];
  return (
    <div className="min-h-screen">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/admin" className="text-sm text-slate-500 hover:underline">Tab room</Link>
          <span className="font-semibold">{tournament.name}</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{format.name}</span>
          <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {nav.map(([label, href]) => (
              <Link key={label} href={`/admin/t/${slug}${href}`} className="text-blue-700 hover:underline">{label}</Link>
            ))}
          </nav>
          <Link href={`/t/${slug}`} className="ml-auto text-xs text-blue-700 hover:underline">Public site ↗</Link>
          <span className="text-xs text-slate-500">{role === "tab_director" ? "Tab director" : "Tab assistant"}</span>
        </div>
      </header>
      <div className="mx-auto max-w-6xl p-6">{children}</div>
    </div>
  );
}
