import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Database } from "@/lib/db-types";
import { env } from "@/lib/env";

/** Server Components, Route Handlers and Server Actions. Import from server code only. */
export async function createClient(): Promise<SupabaseClient<Database>> {
  const store = await cookies();
  return createServerClient<Database>(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only. Middleware refreshes them.
        }
      },
    },
  });
}
