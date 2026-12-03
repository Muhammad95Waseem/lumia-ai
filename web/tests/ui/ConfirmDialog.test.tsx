import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

function setup(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      open
      title="Delete chat?"
      message="This cannot be undone."
      confirmLabel="Delete"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

describe("ConfirmDialog", () => {
  it("shows title and message", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Delete chat?" })).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
  });

  it("starts focus on Cancel for a danger dialog", () => {
    setup({ tone: "danger" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("starts focus on Confirm for a default dialog", () => {
    setup();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete" }));
  });

  it("calls onCancel from Cancel and Escape", () => {
    const { onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("calls onConfirm", async () => {
    const { onConfirm } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  it("keeps Confirm disabled until requireText matches exactly", async () => {
    const { onConfirm } = setup({ tone: "danger", requireText: "DELETE" });
    const confirm = screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement;
    const field = screen.getByLabelText("Type DELETE to confirm");
    expect(confirm.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "delete" } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "DELETE" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  it("does not call onConfirm while the required text is wrong, even on Enter", () => {
    const { onConfirm } = setup({ requireText: "DELETE" });
    const field = screen.getByLabelText("Type DELETE to confirm");
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
