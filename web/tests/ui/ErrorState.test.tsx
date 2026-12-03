import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ErrorState } from "@/components/ui/ErrorState";
import { ApiError } from "@/lib/api";

describe("ErrorState", () => {
  it("is an alert", () => {
    render(<ErrorState error={new ApiError(404, "not_found", "x")} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Not found" })).toBeTruthy();
  });

  it("explains a lost connection", () => {
    render(<ErrorState error={new ApiError(0, "network_error", "x")} />);
    expect(screen.getByRole("heading", { name: "You appear to be offline" })).toBeTruthy();
  });

  it("explains rate limiting without server text", () => {
    render(
      <ErrorState
        error={new ApiError(429, "rate_limited", "internal limiter detail", {}, "req-9")}
      />,
    );
    expect(screen.getByRole("heading", { name: "Too many requests" })).toBeTruthy();
    expect(screen.queryByText(/internal limiter detail/)).toBeNull();
    expect(screen.getByText("Reference: req-9")).toBeTruthy();
  });

  it("never shows server text for a 5xx, but shows the reference", () => {
    render(
      <ErrorState error={new ApiError(500, "internal_error", "SECRET DB DETAIL", {}, "req-1")} />,
    );
    expect(document.body.textContent).not.toContain("SECRET DB DETAIL");
    expect(screen.getByText("Reference: req-1")).toBeTruthy();
  });

  it("shows the server message for other 4xx errors", () => {
    render(<ErrorState error={new ApiError(422, "validation_error", "Topic is too long.")} />);
    expect(screen.getByText("Topic is too long.")).toBeTruthy();
  });

  it("handles an unknown error", () => {
    render(<ErrorState error={new Error("boom")} />);
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("boom");
  });

  it("offers a retry only when given one", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ErrorState error={new Error("x")} />);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    rerender(<ErrorState error={new Error("x")} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
