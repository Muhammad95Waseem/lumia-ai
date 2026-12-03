import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "@/components/ui/Modal";

function Harness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Modal
        open={open}
        title="Profile"
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        footer={<button>Done</button>}
      >
        <button>First</button>
        <button>Second</button>
      </Modal>
    </>
  );
}

function openIt(): HTMLElement {
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

describe("Modal", () => {
  it("renders nothing while closed", () => {
    render(
      <Modal open={false} title="T" onClose={() => undefined}>
        x
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a labelled modal dialog and focuses the first control in the body", () => {
    render(<Harness />);
    openIt();
    const dialog = screen.getByRole("dialog", { name: "Profile" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
  });

  it("closes on Escape and returns focus to the opener", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = openIt();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("traps Tab and Shift+Tab inside the dialog", () => {
    render(<Harness />);
    openIt();
    screen.getByRole("button", { name: "Done" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Done" }));
  });

  it("closes from the Close button and from the overlay, not from inside the panel", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    openIt();
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    openIt();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("a non-dismissible modal has no Close button and ignores the overlay", () => {
    const onClose = vi.fn();
    render(
      <Modal open title="Session ended" onClose={onClose} dismissible={false}>
        <button>Log in</button>
      </Modal>,
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.mouseDown(screen.getByRole("dialog").parentElement as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("locks page scroll while open and restores it", () => {
    render(<Harness />);
    openIt();
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.body.style.overflow).toBe("");
  });

  it("honours initialFocusRef", () => {
    const ref = { current: null as HTMLElement | null };
    render(
      <Modal open title="T" onClose={() => undefined} initialFocusRef={ref}>
        <button>A</button>
        <button
          ref={(el) => {
            ref.current = el;
          }}
        >
          B
        </button>
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "B" }));
  });
});
