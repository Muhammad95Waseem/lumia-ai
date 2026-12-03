import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TextInput } from "@/components/ui/TextInput";

describe("TextInput", () => {
  it("defaults to type=text and forwards props", () => {
    const onChange = vi.fn();
    render(<TextInput aria-label="Name" placeholder="Ada" onChange={onChange} />);
    const input = screen.getByLabelText("Name") as HTMLInputElement;
    expect(input.type).toBe("text");
    fireEvent.change(input, { target: { value: "Grace" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("sets aria-invalid when invalid", () => {
    render(<TextInput aria-label="Name" invalid />);
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBe("true");
  });

  it("is not marked invalid by default", () => {
    render(<TextInput aria-label="Name" />);
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBeNull();
  });
});
