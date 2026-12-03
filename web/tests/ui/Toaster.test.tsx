import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/Toaster";
import { toast, useUi } from "@/lib/stores/ui";

beforeEach(() => {
  useUi.setState({ toasts: [] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Toaster", () => {
  it("announces success politely", () => {
    const { container } = render(<Toaster />);
    act(() => toast("success", "Profile saved."));
    const polite = container.querySelector("[aria-live='polite']") as HTMLElement;
    expect(polite.getAttribute("role")).toBe("status");
    expect(polite.textContent).toContain("Profile saved.");
  });

  it("announces errors assertively", () => {
    const { container } = render(<Toaster />);
    act(() => toast("error", "Could not save."));
    const assertive = container.querySelector("[aria-live='assertive']") as HTMLElement;
    expect(assertive.getAttribute("role")).toBe("alert");
    expect(assertive.textContent).toContain("Could not save.");
  });

  it("dismisses on click", () => {
    render(<Toaster />);
    act(() => toast("info", "Heads up"));
    expect(screen.getByText("Heads up")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Heads up")).toBeNull();
  });

  it("closes on its own", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => toast("success", "Saved"));
    expect(screen.getByText("Saved")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("keeps errors longer than success messages", () => {
    vi.useFakeTimers();
    render(<Toaster />);
    act(() => toast("error", "Failed"));
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.getByText("Failed")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.queryByText("Failed")).toBeNull();
  });

  it("shows at most three toasts", () => {
    render(<Toaster />);
    act(() => {
      for (let i = 1; i <= 5; i++) toast("info", `Message ${i}`);
    });
    expect(screen.queryByText("Message 1")).toBeNull();
    expect(screen.getByText("Message 5")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Dismiss" }).length).toBe(3);
  });
});
