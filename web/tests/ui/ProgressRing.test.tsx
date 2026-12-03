import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProgressRing } from "@/components/ui/ProgressRing";

describe("ProgressRing", () => {
  it("shows the value by default and exposes progressbar semantics", () => {
    render(<ProgressRing value={72} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("72");
    expect(screen.getByText("72%")).toBeTruthy();
  });

  it("renders custom children instead of the value", () => {
    render(
      <ProgressRing value={72}>
        <span>18/25</span>
      </ProgressRing>,
    );
    expect(screen.getByText("18/25")).toBeTruthy();
    expect(screen.queryByText("72%")).toBeNull();
  });

  it("clamps the value and sizes the box", () => {
    const { container } = render(<ProgressRing value={400} size={120} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("width")).toBe("120");
  });
});
