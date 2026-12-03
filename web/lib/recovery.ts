/** Recovery marker (AUTH-F10, AUTH-R1): in memory plus sessionStorage, so a refresh keeps it but a
 * new tab does not. It is a UX guard only; the identity service enforces recovery server-side. */
const KEY = "lumia-recovery";
let memory = false;

export function markRecovery(): void {
  memory = true;
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    /* storage blocked: the in-memory marker still covers this page view */
  }
}

export function hasRecovery(): boolean {
  if (memory) return true;
  try {
    return window.sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function clearRecovery(): void {
  memory = false;
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Reads the `amr` claim of the access token. Returns true when the session was created by an OTP,
 * false when `amr` lists only other methods, and null when it cannot be read.
 */
export function sessionUsedOtp(accessToken: string): boolean | null {
  try {
    const part = accessToken.split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as { amr?: { method?: string }[] };
    if (!Array.isArray(claims.amr)) return null;
    return claims.amr.some((a) => a.method === "otp" || a.method === "recovery");
  } catch {
    return null;
  }
}
