import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { env } from "@/lib/env";

let client: SupabaseClient<Database> | undefined;

/** One browser client per page load. The session lives in cookies, never in localStorage. */
export function createClient(): SupabaseClient<Database> {
  client ??= createBrowserClient<Database>(env.supabaseUrl, env.supabasePublishableKey);
  return client;
}
