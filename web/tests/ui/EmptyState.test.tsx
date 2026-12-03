import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "@/components/ui/EmptyState";

describe("EmptyState", () => {
  it("shows the title, message and action", () => {
    render(
      <EmptyState
        title="No reminders"
        message="Add one to see it here."
        action={<button>Add</button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "No reminders" })).toBeTruthy();
    expect(screen.getByText("Add one to see it here.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
  });

  it("works with only a title", () => {
    render(<EmptyState title="Nothing yet" />);
    expect(screen.getByRole("heading", { name: "Nothing yet" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("uses a decorative hatch mark", () => {
    const { container } = render(<EmptyState title="Nothing yet" />);
    const mark = container.querySelector("[aria-hidden='true']");
    expect(mark?.className).toContain("hatch");
  });
});
