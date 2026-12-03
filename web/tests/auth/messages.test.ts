import { describe, expect, it } from "vitest";
import { authErrorMessage, MSG } from "@/lib/messages";

describe("authErrorMessage (AUTH-S10)", () => {
  it("maps rate limits", () => {
    expect(authErrorMessage({ status: 429 })).toBe(MSG.rateLimited);
    expect(authErrorMessage({ code: "over_email_send_rate_limit" })).toBe(MSG.rateLimited);
    expect(authErrorMessage({ message: "Email rate limit exceeded" })).toBe(MSG.rateLimited);
  });

  it("maps an unauthorized recipient", () => {
    expect(authErrorMessage({ message: "Email address not authorized" })).toBe(
      MSG.emailNotAuthorized,
    );
  });

  it("maps expired codes and links", () => {
    expect(authErrorMessage({ code: "otp_expired" })).toBe(MSG.codeExpired);
    expect(authErrorMessage({ message: "Token has expired or is invalid" })).toBe(MSG.codeExpired);
  });

  it("maps password errors", () => {
    expect(authErrorMessage({ code: "same_password" })).toBe(MSG.samePassword);
    expect(authErrorMessage({ code: "weak_password" })).toBe(MSG.weakPassword);
  });

  it("maps network failures", () => {
    expect(authErrorMessage({ status: 0, message: "x" })).toBe(MSG.network);
    expect(authErrorMessage({ message: "Failed to fetch" })).toBe(MSG.network);
  });

  it("uses the fallback and never leaks provider text", () => {
    expect(authErrorMessage(null)).toBe(MSG.generic);
    expect(
      authErrorMessage({ message: "duplicate key value violates constraint users_pkey" }),
    ).toBe(MSG.generic);
    expect(authErrorMessage({ status: 500 }, MSG.sendFailed)).toBe(MSG.sendFailed);
  });
});

describe("copy (PRD 5)", () => {
  it("uses the PRD wording", () => {
    expect(MSG.loginFailed).toBe("Incorrect email or password.");
    expect(MSG.passwordChanged).toBe("Password updated. Please log in.");
    expect(MSG.codeInvalid).toBe("Incorrect or expired code.");
    expect(MSG.forgotSent).toContain("If an account exists");
  });

  it("login failure does not say which field was wrong", () => {
    expect(MSG.loginFailed).not.toMatch(/email (does not|not found)|no account|wrong password/i);
  });
});
