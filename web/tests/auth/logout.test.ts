import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ signOut: vi.fn(), hardNavigate: vi.fn(), reset: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { signOut: m.signOut } }),
}));
vi.mock("@/lib/navigate", () => ({ hardNavigate: m.hardNavigate }));
vi.mock("@/lib/stores/registry", () => ({ resetAllStores: m.reset }));

import { endLocalSession, isIntentionalSignOut, logout } from "@/lib/logout";

beforeEach(() => {
  vi.clearAllMocks();
  m.signOut.mockResolvedValue({ error: null });
  window.sessionStorage.clear();
  document.cookie = "sb-proj-auth-token=abc; Path=/";
  document.cookie = "sb-proj-auth-token.0=abc; Path=/";
  document.cookie = "other=keep; Path=/";
});

// Declared first: the flag is module state and flips for good once a sign-out starts.
describe("isIntentionalSignOut", () => {
  it("is false until this tab signs out", async () => {
    expect(isIntentionalSignOut()).toBe(false);
    await endLocalSession();
    expect(isIntentionalSignOut()).toBe(true);
  });
});

describe("endLocalSession", () => {
  it("signs out locally, resets stores and clears session storage", async () => {
    window.sessionStorage.setItem("lumia:quiz:draft", "x");
    const result = await endLocalSession();
    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.reset).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.length).toBe(0);
    expect(result).toEqual({ revoked: true });
  });

  it("removes the local session cookies and reports not revoked when sign-out returns an error", async () => {
    m.signOut.mockResolvedValue({ error: { message: "offline" } });
    const result = await endLocalSession();
    expect(result).toEqual({ revoked: false });
    expect(document.cookie).not.toContain("sb-proj-auth-token");
    expect(document.cookie).toContain("other=keep");
    expect(m.reset).toHaveBeenCalledTimes(1);
  });

  it("does the same when sign-out throws", async () => {
    m.signOut.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = await endLocalSession();
    expect(result.revoked).toBe(false);
    expect(document.cookie).not.toContain("sb-proj-auth-token");
    expect(m.reset).toHaveBeenCalledTimes(1);
  });
});

describe("logout", () => {
  it("ends the session and then does a full navigation to login", async () => {
    await logout();
    expect(m.signOut).toHaveBeenCalledTimes(1);
    expect(m.hardNavigate).toHaveBeenCalledWith("/login");
    expect(m.signOut.mock.invocationCallOrder[0]).toBeLessThan(
      m.hardNavigate.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("still navigates when the identity service is unreachable", async () => {
    m.signOut.mockRejectedValue(new Error("down"));
    await logout();
    expect(m.hardNavigate).toHaveBeenCalledWith("/login");
  });
});
