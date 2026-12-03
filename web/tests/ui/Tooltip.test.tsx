import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Tooltip } from "@/components/ui/Tooltip";

function tip(container: HTMLElement): HTMLElement {
  return container.querySelector("[role='tooltip']") as HTMLElement;
}

describe("Tooltip", () => {
  it("is closed by default and linked to the control", () => {
    const { container } = render(
      <Tooltip text="Course cannot be combined">
        <button>Course</button>
      </Tooltip>,
    );
    const t = tip(container);
    expect(t.hasAttribute("data-open")).toBe(false);
    expect(screen.getByRole("button", { name: "Course" }).getAttribute("aria-describedby")).toBe(
      t.id,
    );
    expect(t.textContent).toBe("Course cannot be combined");
  });

  it("opens on hover and closes on leave", () => {
    const { container } = render(
      <Tooltip text="Tip">
        <button>Btn</button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "Btn" });
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    expect(tip(container).hasAttribute("data-open")).toBe(true);
    fireEvent.mouseLeave(button.parentElement as HTMLElement);
    expect(tip(container).hasAttribute("data-open")).toBe(false);
  });

  it("opens on keyboard focus and closes on blur", () => {
    const { container } = render(
      <Tooltip text="Tip">
        <button>Btn</button>
      </Tooltip>,
    );
    const button = screen.getByRole("button", { name: "Btn" });
    fireEvent.focus(button);
    expect(tip(container).hasAttribute("data-open")).toBe(true);
    fireEvent.blur(button);
    expect(tip(container).hasAttribute("data-open")).toBe(false);
  });

  it("closes on Escape", () => {
    const { container } = render(
      <Tooltip text="Tip">
        <button>Btn</button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole("button", { name: "Btn" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(tip(container).hasAttribute("data-open")).toBe(false);
  });
});
