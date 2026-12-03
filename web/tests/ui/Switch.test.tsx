import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Switch } from "@/components/ui/Switch";

describe("Switch", () => {
  it("exposes role=switch with its label", () => {
    render(<Switch checked={false} label="Dark theme" onChange={() => undefined} />);
    const s = screen.getByRole("switch", { name: "Dark theme" }) as HTMLInputElement;
    expect(s.checked).toBe(false);
  });

  it("reports the new state", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} label="Dark theme" onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "Dark theme" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("is disabled when asked", () => {
    render(<Switch checked label="Dark theme" disabled onChange={() => undefined} />);
    expect((screen.getByRole("switch") as HTMLInputElement).disabled).toBe(true);
  });
});
