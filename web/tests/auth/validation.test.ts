import { describe, expect, it } from "vitest";
import {
  isPasswordValid,
  normalizeEmail,
  passwordChecks,
  validateEmail,
  validateName,
  validateOtp,
  validatePasswordMatch,
  OTP_LENGTH,
  PASSWORD_MAX,
} from "@/lib/validation";

describe("password policy (AUTH-S1)", () => {
  it("accepts a password that meets every rule", () => {
    expect(isPasswordValid("Str0ng!Passw0rd")).toBe(true);
  });

  it.each([
    ["too short", "Ab1!xyz"],
    ["no uppercase", "abcdef1!"],
    ["no lowercase", "ABCDEF1!"],
    ["no digit", "Abcdefg!"],
    ["no special character", "Abcdefg1"],
  ])("rejects %s", (_name, pw) => {
    expect(isPasswordValid(pw)).toBe(false);
  });

  it("allows the maximum length and rejects one more", () => {
    const base = "Aa1!";
    expect(isPasswordValid(base + "x".repeat(PASSWORD_MAX - base.length))).toBe(true);
    expect(isPasswordValid(base + "x".repeat(PASSWORD_MAX - base.length + 1))).toBe(false);
  });

  it("reports each requirement separately for the live checklist", () => {
    const checks = passwordChecks("abc");
    expect(checks.map((c) => c.id)).toEqual(["length", "upper", "lower", "digit", "special"]);
    expect(checks.find((c) => c.id === "lower")?.ok).toBe(true);
    expect(checks.filter((c) => !c.ok).length).toBe(4);
  });

  it("counts a space or underscore as special only when it is a symbol", () => {
    expect(passwordChecks("Abcdefg1_").find((c) => c.id === "special")?.ok).toBe(true);
    expect(passwordChecks("Abcdefg1 ").find((c) => c.id === "special")?.ok).toBe(false);
  });

  it("treats non-Latin letters as letters, not as special characters", () => {
    expect(passwordChecks("Пароль12").find((c) => c.id === "special")?.ok).toBe(false);
  });
});

describe("names (AUTH-SU1)", () => {
  it.each(["Ada", "Zoë", "عائشہ", "李雷", "Mary-Jane", "O'Brien", "O’Brien", "Anne Marie", "José"])(
    "accepts %s",
    (name) => {
      expect(validateName(name)).toBeNull();
    },
  );

  it.each(["R2D2", "Bob  Smith", "a@b", "Ann!", "-Ann", "Ann-", " ", "", "x<script>"])(
    "rejects %j",
    (name) => {
      expect(validateName(name)).not.toBeNull();
    },
  );

  it("trims surrounding spaces", () => {
    expect(validateName("  Ada  ")).toBeNull();
  });

  it("enforces 50 characters, counting code points", () => {
    expect(validateName("a".repeat(50))).toBeNull();
    expect(validateName("a".repeat(51))).toMatch(/50/);
    expect(validateName("𝒜".repeat(50))).toBeNull();
  });

  it("names the field in the required message", () => {
    expect(validateName("", "first name")).toBe("Enter your first name.");
  });
});

describe("email", () => {
  it.each(["a@b.co", "first.last+tag@example.com"])("accepts %s", (e) => {
    expect(validateEmail(e)).toBeNull();
  });
  it.each(["", "plain", "a@b", "a b@c.com", "@c.com", `${"a".repeat(250)}@b.com`])(
    "rejects %j",
    (e) => {
      expect(validateEmail(e)).not.toBeNull();
    },
  );
  it("normalises case and whitespace", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe("ada@example.com");
  });
});

describe("one-time code (AUTH-F3)", () => {
  it("accepts exactly OTP_LENGTH digits", () => {
    expect(OTP_LENGTH).toBe(6);
    expect(validateOtp("123456")).toBeNull();
  });
  it.each(["", "12345", "1234567", "12345a", "12 456"])("rejects %j", (c) => {
    expect(validateOtp(c)).not.toBeNull();
  });
});

describe("password confirmation", () => {
  it("matches exactly, case-sensitive and untrimmed", () => {
    expect(validatePasswordMatch("Abc1!xyz", "Abc1!xyz")).toBeNull();
    expect(validatePasswordMatch("Abc1!xyz", "abc1!xyz")).not.toBeNull();
    expect(validatePasswordMatch("Abc1!xyz", "Abc1!xyz ")).not.toBeNull();
  });
});
