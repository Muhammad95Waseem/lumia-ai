import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Avatar, initialsOf } from "@/components/ui/Avatar";

describe("initialsOf", () => {
  it("takes the first letter of the first two words", () => {
    expect(initialsOf("Aisha Khan")).toBe("AK");
    expect(initialsOf("  mary  jane  watson ")).toBe("MJ");
  });

  it("is Unicode safe", () => {
    expect(initialsOf("Zoë Ångström")).toBe("ZÅ");
    expect(initialsOf("𝒜da Lovelace")).toBe("𝒜L");
  });

  it("handles a single word and an empty name", () => {
    expect(initialsOf("Ada")).toBe("A");
    expect(initialsOf("   ")).toBe("?");
  });
});

describe("Avatar", () => {
  it("is an image named by the full name, showing initials", () => {
    render(<Avatar name="Aisha Khan" />);
    const a = screen.getByRole("img", { name: "Aisha Khan" });
    expect(a.textContent).toBe("AK");
  });

  it("sizes itself", () => {
    render(<Avatar name="Aisha Khan" size={64} />);
    expect(screen.getByRole("img").style.width).toBe("64px");
  });
});
