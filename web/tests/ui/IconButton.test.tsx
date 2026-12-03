import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IconButton } from "@/components/ui/IconButton";

describe("IconButton", () => {
  it("is named by its label", () => {
    render(<IconButton label="Copy code" icon={<svg />} />);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  });

  it("calls onClick and respects disabled", () => {
    const onClick = vi.fn();
    const { rerender } = render(<IconButton label="Go" icon={<svg />} onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<IconButton label="Go" icon={<svg />} onClick={onClick} disabled />);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
