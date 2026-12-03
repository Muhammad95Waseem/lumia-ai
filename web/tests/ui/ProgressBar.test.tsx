import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProgressBar } from "@/components/ui/ProgressBar";

describe("ProgressBar", () => {
  it("exposes progressbar semantics and a label", () => {
    render(<ProgressBar value={42} label="Course progress" />);
    const bar = screen.getByRole("progressbar", { name: "Course progress" });
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(screen.getByText("42%")).toBeTruthy();
  });

  it("clamps out-of-range and non-finite values", () => {
    const { rerender } = render(<ProgressBar value={150} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    rerender(<ProgressBar value={-5} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    rerender(<ProgressBar value={Number.NaN} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  });

  it("prints the number outside the fill when the fill is short", () => {
    const { container } = render(<ProgressBar value={10} />);
    expect(screen.getAllByText("10%").length).toBe(1);
    expect(container.querySelector(".fill")?.textContent).toBe("");
  });

  it("prints the number inside the fill when it is long enough", () => {
    const { container } = render(<ProgressBar value={60} />);
    expect(container.querySelector(".fill")?.textContent).toBe("60%");
  });
});
