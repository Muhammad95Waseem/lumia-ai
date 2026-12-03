import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Tabs } from "@/components/ui/Tabs";

const tabs = [
  { id: "a", label: "Tests" },
  { id: "b", label: "Output" },
  { id: "c", label: "Notes" },
];

describe("Tabs", () => {
  it("marks the selected tab and uses roving tabindex", () => {
    render(<Tabs tabs={tabs} value="b" onChange={() => undefined} />);
    const selected = screen.getByRole("tab", { name: "Output" });
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(selected.getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("tab", { name: "Tests" }).getAttribute("tabindex")).toBe("-1");
  });

  it("links each tab to its panel by id", () => {
    render(<Tabs tabs={tabs} value="a" onChange={() => undefined} />);
    const t = screen.getByRole("tab", { name: "Tests" });
    expect(t.id).toBe("tab-a");
    expect(t.getAttribute("aria-controls")).toBe("panel-a");
  });

  it("changes on click", () => {
    const onChange = vi.fn();
    render(<Tabs tabs={tabs} value="a" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    expect(onChange).toHaveBeenCalledWith("c");
  });

  it("moves with arrow keys, wraps, and supports Home and End", () => {
    const onChange = vi.fn();
    render(<Tabs tabs={tabs} value="a" onChange={onChange} />);
    const first = screen.getByRole("tab", { name: "Tests" });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("b");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(first, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Notes" }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("a");
  });
});
