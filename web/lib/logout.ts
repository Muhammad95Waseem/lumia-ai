import { hardNavigate } from "@/lib/navigate";
import { createClient } from "@/lib/supabase/browser";
import { resetAllStores } from "@/lib/stores/registry";

let intentional = false;

/** True once this tab has started its own sign-out, so SessionExpiredModal stays quiet. */
export function isIntentionalSignOut(): boolean {
  return intentional;
}

function clearSupabaseCookies(): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name && /^sb-.+-auth-token/.test(name)) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
    }
  }
}

/**
 * Ends this browser's session and wipes protected client state (NAV-L1). When the identity service
 * cannot be reached the local session is still removed (NAV-L3); the server-side revocation is then
 * not claimed. Does not navigate: callers decide where to go.
 */
export async function endLocalSession(): Promise<{ revoked: boolean }> {
  intentional = true;
  let revoked = true;
  try {
    const { error } = await createClient().auth.signOut({ scope: "local" });
    if (error) {
      revoked = false;
      clearSupabaseCookies();
    }
  } catch {
    revoked = false;
    clearSupabaseCookies();
  }
  resetAllStores();
  try {
    window.sessionStorage.clear();
  } catch {
    /* storage blocked */
  }
  return { revoked };
}

/** Logout: end the session, then a full navigation so no cached protected page survives (NAV-L2). */
export async function logout(): Promise<void> {
  await endLocalSession();
  hardNavigate("/login");
}
