import { requireTournament } from "@/lib/services/auth";
import type { AuditLogRow } from "@/lib/db/types";
import { Card } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit log" };

export default async function Audit({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ page?: string }> }) {
  const { slug } = await params;
  const page = Math.max(0, Number((await searchParams).page ?? 0) || 0);
  const ctx = await requireTournament(slug);
  const size = 100;
  const { data } = await ctx.supabase.from("audit_log").select("*").eq("tournament_id", ctx.tournament.id)
    .order("created_at", { ascending: false }).range(page * size, page * size + size - 1).returns<AuditLogRow[]>();
  const { data: adjs } = await ctx.supabase.from("adjudicators").select("id,name").eq("tournament_id", ctx.tournament.id);
  const adjName = new Map((adjs ?? []).map((a) => [a.id as string, a.name as string]));
  return (
    <Card title="Audit log">
      <p className="mb-3 text-sm text-slate-600">Every import, draw change, ballot (and every edit with its previous version), round step and settings change. Entries cannot be edited.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500"><tr><th className="py-1 pr-3">When</th><th className="pr-3">Who</th><th className="pr-3">Action</th><th>Details</th></tr></thead>
          <tbody>
            {(data ?? []).map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="whitespace-nowrap py-1 pr-3">{new Date(r.created_at).toLocaleString()}</td>
                <td className="pr-3">{r.actor_adjudicator_id ? `Judge: ${adjName.get(r.actor_adjudicator_id) ?? "?"}` : r.actor_user_id ? "Tab room" : "System"}</td>
                <td className="pr-3 font-mono text-xs">{r.action}</td>
                <td>
                  <details>
                    <summary className="cursor-pointer text-xs text-blue-700">show</summary>
                    {r.before != null && <pre className="mt-1 max-h-48 overflow-auto rounded bg-red-50 p-2 text-xs">before: {JSON.stringify(r.before, null, 1)}</pre>}
                    {r.after != null && <pre className="mt-1 max-h-48 overflow-auto rounded bg-green-50 p-2 text-xs">after: {JSON.stringify(r.after, null, 1)}</pre>}
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex gap-4 text-sm">
        {page > 0 && <a className="text-blue-700 underline" href={`?page=${page - 1}`}>← Newer</a>}
        {(data?.length ?? 0) === size && <a className="text-blue-700 underline" href={`?page=${page + 1}`}>Older →</a>}
      </div>
    </Card>
  );
}
