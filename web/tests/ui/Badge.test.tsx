import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Badge } from "@/components/ui/Badge";

describe("Badge", () => {
  it("renders its content for every tone", () => {
    for (const tone of ["neutral", "sun", "success", "warning", "danger"] as const) {
      const { unmount } = render(<Badge tone={tone}>{tone}</Badge>);
      expect(screen.getByText(tone)).toBeTruthy();
      unmount();
    }
  });

  it("defaults to neutral", () => {
    render(<Badge>3</Badge>);
    expect(screen.getByText("3").className).toContain("neutral");
  });
});
