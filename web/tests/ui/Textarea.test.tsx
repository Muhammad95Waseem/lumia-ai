import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Textarea } from "@/components/ui/Textarea";

describe("Textarea", () => {
  it("renders a textarea with rows and forwards change", () => {
    const onChange = vi.fn();
    render(<Textarea aria-label="Notes" rows={6} onChange={onChange} />);
    const t = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    expect(t.rows).toBe(6);
    fireEvent.change(t, { target: { value: "hello" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("sets aria-invalid when invalid", () => {
    render(<Textarea aria-label="Notes" invalid />);
    expect(screen.getByLabelText("Notes").getAttribute("aria-invalid")).toBe("true");
  });
});
