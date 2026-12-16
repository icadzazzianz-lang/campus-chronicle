import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseServiceKey, supabaseUrl } from "./env";

/**
 * Service-role client. BYPASSES RLS — use only in server code that has already
 * authorised the caller (e.g. resolved a judge's private token).
 */
export function createSupabaseServiceClient() {
  return createClient(supabaseUrl(), supabaseServiceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
