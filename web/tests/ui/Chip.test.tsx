import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Chip } from "@/components/ui/Chip";

describe("Chip", () => {
  it("renders its content", () => {
    render(<Chip tone="success">Passed</Chip>);
    expect(screen.getByText("Passed")).toBeTruthy();
  });

  it("has no remove button without onRemove", () => {
    render(<Chip>Python</Chip>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("calls onRemove from the remove button", () => {
    const onRemove = vi.fn();
    render(<Chip onRemove={onRemove}>Python</Chip>);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
