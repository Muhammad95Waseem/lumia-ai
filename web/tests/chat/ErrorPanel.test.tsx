// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { ApiError } from "@/lib/api";
import { infoFromCode, toErrorInfo } from "@/lib/chat/errors";

vi.mock("@/components/ui/LimitNotice", () => ({
  LimitNotice: (p: { error: ApiError }) => (
    <div role="status">Limit: {String(p.error.details.resets_at)}</div>
  ),
}));

describe("error panel (acceptance 4)", () => {
  afterEach(cleanup);

  it("shows the limit notice for a limit hit, with the reset time from the error", () => {
    const info = toErrorInfo(
      new ApiError(429, "limit_reached", "Daily limit reached", {
        resets_at: "2026-11-30T00:00:00Z",
      }),
    );
    render(<ErrorPanel info={info} onRetry={() => undefined} />);
    expect(screen.getByRole("status").textContent).toContain("2026-11-30T00:00:00Z");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("offers Retry for an AI failure and calls it", () => {
    const onRetry = vi.fn();
    render(<ErrorPanel info={infoFromCode("ai_unavailable")} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("offers no Retry for a validation error", () => {
    render(
      <ErrorPanel info={infoFromCode("validation_error", "Too long")} onRetry={() => undefined} />,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Too long");
  });

  it("shows a copyable support code when the server sent a request id", () => {
    const info = toErrorInfo(new ApiError(500, "internal_error", "x", {}, "req-42"));
    render(<ErrorPanel info={info} />);
    expect(screen.getByRole("button", { name: "Copy support code" }).textContent).toContain(
      "req-42",
    );
  });
});
