import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "@/components/ui/PageHeader";

describe("PageHeader", () => {
  it("renders the page h1", () => {
    render(<PageHeader title="Quiz" />);
    expect(screen.getByRole("heading", { level: 1, name: "Quiz" })).toBeTruthy();
  });

  it("renders subtitle and actions when given", () => {
    render(
      <PageHeader
        title="Quiz"
        subtitle="Practice with feedback."
        actions={<button>New quiz</button>}
      />,
    );
    expect(screen.getByText("Practice with feedback.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New quiz" })).toBeTruthy();
  });

  it("omits optional parts", () => {
    const { container } = render(<PageHeader title="Quiz" />);
    expect(container.querySelector("p")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
