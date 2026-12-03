import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Card } from "@/components/ui/Card";

describe("Card", () => {
  it("renders children in a div by default", () => {
    const { container } = render(<Card>Hello</Card>);
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(container.firstElementChild?.tagName).toBe("DIV");
  });

  it("renders the requested element", () => {
    const { container } = render(<Card as="section">Body</Card>);
    expect(container.firstElementChild?.tagName).toBe("SECTION");
  });

  it("applies the glass surface and interactive class", () => {
    const { container } = render(<Card interactive>Body</Card>);
    const cls = container.firstElementChild?.className ?? "";
    expect(cls).toContain("glass");
    expect(cls).toContain("interactive");
  });
});
