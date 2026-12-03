import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ROUTES } from "@/lib/routes";

export type SessionUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  timezone: string;
};

type ProfileRow = {
  first_name?: string | null;
  last_name?: string | null;
  timezone?: string | null;
};

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * Server only. Validates the session with Supabase Auth (getUser, not getSession) and redirects to
 * /login when there is none. ASSUMPTION: `profiles` has first_name, last_name and timezone; the
 * sign-up metadata is the fallback until Agent 2's profile row exists.
 */
export async function requireUser(): Promise<SessionUser> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  const user = data.user;
  if (error || !user || !user.email_confirmed_at) redirect(ROUTES.login);

  const meta = user.user_metadata as Record<string, unknown>;
  let profile: ProfileRow | null = null;
  try {
    const res = await supabase
      .from("profiles")
      .select("first_name,last_name,timezone")
      .eq("user_id", user.id)
      .maybeSingle();
    profile = (res.data as ProfileRow | null) ?? null;
  } catch {
    profile = null;
  }

  return {
    id: user.id,
    email: user.email ?? "",
    firstName: str(profile?.first_name) || str(meta.first_name),
    lastName: str(profile?.last_name) || str(meta.last_name),
    timezone: str(profile?.timezone) || "UTC",
  };
}
