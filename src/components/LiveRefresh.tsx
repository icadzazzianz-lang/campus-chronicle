"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/db/client-browser";

/**
 * Refreshes the page when ballots or debate statuses change (Supabase
 * Realtime), with a polling fallback for networks that block websockets.
 */
export function LiveRefresh({ roundId, pollSeconds = 20 }: { roundId: string; pollSeconds?: number }) {
  const router = useRouter();
  const [live, setLive] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const bump = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; router.refresh(); }, 400);
    };
    const poll = setInterval(() => router.refresh(), pollSeconds * 1000);
    let cleanup = () => {};
    try {
      const supabase = createSupabaseBrowserClient();
      const channel = supabase
        .channel(`round-${roundId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "debates", filter: `round_id=eq.${roundId}` }, bump)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "ballots" }, bump)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "rounds", filter: `id=eq.${roundId}` }, bump)
        .subscribe((status) => setLive(status === "SUBSCRIBED"));
      cleanup = () => { supabase.removeChannel(channel); };
    } catch (e) {
      // Realtime unavailable: polling alone keeps the board fresh.
      console.warn("Live updates unavailable", e);
    }
    return () => {
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      cleanup();
    };
  }, [roundId, pollSeconds, router]);
  return (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
      <span className={live ? "h-2 w-2 rounded-full bg-green-500" : "h-2 w-2 rounded-full bg-slate-300"} />
      {live ? "Live" : `Auto-refresh every ${pollSeconds}s`}
    </span>
  );
}
