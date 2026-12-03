import { describe, expect, it } from "vitest";
import { ROUTES, safeReturnTo } from "@/lib/routes";

describe("safeReturnTo (A7)", () => {
  it.each([
    "/chat",
    "/chat/abc",
    "/courses/12?tab=notes",
    "/quiz#top",
    "/sandbox",
    "/dashboard",
    "/analysis",
  ])("accepts %s", (p) => {
    expect(safeReturnTo(p)).toBe(p);
  });

  it.each([
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "https://evil.example",
    "http://localhost:3000/chat",
    "javascript:alert(1)",
    "data:text/html,x",
    "chat",
    "/admin",
    "/login",
    "/dashboardx",
    "/chat\nSet-Cookie: x=1",
    "/chat\u0000",
    "/chat\\..\\evil",
  ])("falls back to Chat for %j", (p) => {
    expect(safeReturnTo(p)).toBe(ROUTES.chat);
  });

  it("falls back for empty values", () => {
    expect(safeReturnTo(undefined)).toBe(ROUTES.chat);
    expect(safeReturnTo(null)).toBe(ROUTES.chat);
    expect(safeReturnTo("")).toBe(ROUTES.chat);
  });
});
