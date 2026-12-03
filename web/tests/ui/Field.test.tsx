import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Field } from "@/components/ui/Field";
import { TextInput } from "@/components/ui/TextInput";

describe("Field", () => {
  it("associates the label with the control", () => {
    render(
      <Field label="Email">
        <TextInput />
      </Field>,
    );
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("announces the error, marks the control invalid and describes it", () => {
    render(
      <Field label="Email" error="Enter a valid email address." hint="Work address">
        <TextInput />
      </Field>,
    );
    const input = screen.getByLabelText("Email");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Enter a valid email address.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const described = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described).toContain(alert.id);
    expect(described.length).toBe(2);
  });

  it("keeps the control's own id", () => {
    render(
      <Field label="Name">
        <TextInput id="mine" />
      </Field>,
    );
    expect(screen.getByLabelText("Name").id).toBe("mine");
  });

  it("shows no alert without an error", () => {
    render(
      <Field label="Name">
        <TextInput />
      </Field>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Name").getAttribute("aria-invalid")).toBeNull();
  });
});
