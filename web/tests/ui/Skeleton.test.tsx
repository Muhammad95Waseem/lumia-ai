import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Skeleton } from "@/components/ui/Skeleton";

describe("Skeleton", () => {
  it("is hidden from assistive technology", () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  it("applies the requested size", () => {
    const { container } = render(<Skeleton width={120} height="2rem" radius={8} />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.style.width).toBe("120px");
    expect(el.style.height).toBe("2rem");
    expect(el.style.borderRadius).toBe("8px");
  });

  it("sets no inline size by default", () => {
    const { container } = render(<Skeleton />);
    expect((container.firstElementChild as HTMLElement).getAttribute("style")).toBeNull();
  });
});
