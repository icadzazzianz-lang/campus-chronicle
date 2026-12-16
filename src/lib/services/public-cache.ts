import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/db/client-server";
import { loadPublicState } from "./public";

/** One public-state load per request, shared by the layout and the page. */
export const getPublicState = cache(async (slug: string) => {
  const db = await createSupabaseServerClient();
  const s = await loadPublicState(db, slug);
  if (!s) notFound();
  return s;
});
