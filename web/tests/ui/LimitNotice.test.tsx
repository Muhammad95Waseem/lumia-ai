import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LimitNotice } from "@/components/ui/LimitNotice";
import { ApiError } from "@/lib/api";

describe("LimitNotice", () => {
  it("shows when the limit resets", () => {
    const resets = new Date(Date.now() + 3 * 3_600_000).toISOString();
    render(<LimitNotice error={new ApiError(429, "rate_limited", "x", { resets_at: resets })} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("Limit reached.");
    expect(note.textContent).toMatch(/You can try again .* at \d{2}:\d{2}\./);
  });

  it("works when resets_at is absent", () => {
    render(<LimitNotice error={new ApiError(429, "rate_limited", "x")} />);
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("Limit reached.");
    expect(note.textContent).toContain("Try again later.");
  });

  it("falls back when resets_at is not a valid date", () => {
    render(<LimitNotice error={new ApiError(429, "rate_limited", "x", { resets_at: "soon" })} />);
    expect(screen.getByRole("status").textContent).toContain("Try again later.");
  });

  it("ignores a non-string resets_at", () => {
    render(<LimitNotice error={new ApiError(429, "rate_limited", "x", { resets_at: 123 })} />);
    expect(screen.getByRole("status").textContent).toContain("Try again later.");
  });
});
