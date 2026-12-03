import { afterEach, describe, expect, it } from "vitest";
import { clearRecovery, hasRecovery, markRecovery, sessionUsedOtp } from "@/lib/recovery";

function jwt(claims: unknown): string {
  const b64 = (o: unknown): string =>
    btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
}

afterEach(() => clearRecovery());

describe("recovery marker (AUTH-F10)", () => {
  it("starts unset, then set, then cleared", () => {
    expect(hasRecovery()).toBe(false);
    markRecovery();
    expect(hasRecovery()).toBe(true);
    clearRecovery();
    expect(hasRecovery()).toBe(false);
  });

  it("survives a refresh through sessionStorage", () => {
    markRecovery();
    expect(window.sessionStorage.getItem("lumia-recovery")).toBe("1");
    expect(hasRecovery()).toBe(true);
  });

  it("is restored from sessionStorage when memory is empty", () => {
    clearRecovery();
    window.sessionStorage.setItem("lumia-recovery", "1");
    expect(hasRecovery()).toBe(true);
  });
});

describe("sessionUsedOtp", () => {
  it("is true when amr lists otp", () => {
    expect(sessionUsedOtp(jwt({ amr: [{ method: "otp", timestamp: 1 }] }))).toBe(true);
  });
  it("is false when amr lists only a password login", () => {
    expect(sessionUsedOtp(jwt({ amr: [{ method: "password", timestamp: 1 }] }))).toBe(false);
  });
  it("is null when it cannot tell", () => {
    expect(sessionUsedOtp(jwt({ sub: "x" }))).toBeNull();
    expect(sessionUsedOtp("garbage")).toBeNull();
    expect(sessionUsedOtp("a.%%%.c")).toBeNull();
    expect(sessionUsedOtp("")).toBeNull();
  });
});
