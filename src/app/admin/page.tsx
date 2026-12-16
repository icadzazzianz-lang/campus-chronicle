import Link from "next/link";
import { requireUser } from "@/lib/services/auth";
import { Card } from "@/components/ui";
import { CreateTournamentForm } from "./CreateTournamentForm";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { signOut } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tab room" };

export default async function AdminHome() {
  const { supabase, user } = await requireUser();
  const { data: tournaments, error } = await supabase.from("tournaments").select("slug,name,format").order("created_at", { ascending: false });
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Tab room</h1>
        <form action={signOut} className="text-sm text-slate-600">
          {user.email} · <button className="underline">Sign out</button>
        </form>
      </header>
      <Card title="Your tournaments">
        {error && <p className="text-sm text-red-700">{error.message}</p>}
        {tournaments?.length ? (
          <ul className="divide-y">
            {tournaments.map((t) => (
              <li key={t.slug} className="flex justify-between py-2">
                <Link href={`/admin/t/${t.slug}`} className="font-medium text-blue-700 hover:underline">{t.name}</Link>
                <span className="text-sm uppercase text-slate-500">{t.format}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">None yet.</p>
        )}
      </Card>
      <Card title="New tournament">
        <CreateTournamentForm />
      </Card>
      <Card title="Your password">
        <ChangePasswordForm />
      </Card>
    </main>
  );
}
