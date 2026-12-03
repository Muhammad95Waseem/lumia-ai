import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Checkbox } from "@/components/ui/Checkbox";

describe("Checkbox", () => {
  it("is named by its label and reflects checked", () => {
    render(<Checkbox checked label="I agree" onChange={() => undefined} />);
    const box = screen.getByRole("checkbox", { name: "I agree" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
  });

  it("reports the new state", () => {
    const onChange = vi.fn();
    render(<Checkbox checked={false} label="I agree" onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "I agree" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("cannot be toggled when disabled", () => {
    const onChange = vi.fn();
    render(<Checkbox checked={false} disabled label="I agree" onChange={onChange} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "I agree" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
