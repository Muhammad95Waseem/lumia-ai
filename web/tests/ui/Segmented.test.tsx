import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Segmented } from "@/components/ui/Segmented";

const options = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
];

describe("Segmented", () => {
  it("is a labelled radiogroup with one checked option", () => {
    render(
      <Segmented
        aria-label="Difficulty"
        options={options}
        value="medium"
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole("radiogroup", { name: "Difficulty" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Medium" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Easy" }).getAttribute("aria-checked")).toBe("false");
  });

  it("changes on click", () => {
    const onChange = vi.fn();
    render(
      <Segmented aria-label="Difficulty" options={options} value="easy" onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Hard" }));
    expect(onChange).toHaveBeenCalledWith("hard");
  });

  it("moves with arrow keys and wraps", () => {
    const onChange = vi.fn();
    render(
      <Segmented aria-label="Difficulty" options={options} value="easy" onChange={onChange} />,
    );
    const easy = screen.getByRole("radio", { name: "Easy" });
    fireEvent.keyDown(easy, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("medium");
    fireEvent.keyDown(easy, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("hard");
  });

  it("shows a check on the selected option, not colour alone", () => {
    const { container } = render(
      <Segmented
        aria-label="Difficulty"
        options={options}
        value="easy"
        onChange={() => undefined}
      />,
    );
    expect(container.querySelectorAll("svg").length).toBe(1);
  });
});
