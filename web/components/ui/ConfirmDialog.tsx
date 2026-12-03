"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/TextInput";
import styles from "./ConfirmDialog.module.css";

/** Danger dialogs start with focus on Cancel. With `requireText`, Confirm stays disabled until the
 * field matches exactly. `onConfirm` may be async: Confirm shows a spinner until it settles. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  tone = "default",
  onConfirm,
  onCancel,
  requireText,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone?: "danger" | "default";
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  requireText?: string;
}) {
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const inputId = useId();

  useEffect(() => {
    if (!open) {
      setTyped("");
      setPending(false);
    }
  }, [open]);

  const matches = requireText === undefined || typed === requireText;

  async function confirm(): Promise<void> {
    if (!matches || pending) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      size="sm"
      initialFocusRef={tone === "danger" ? cancelRef : confirmRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            variant={tone === "danger" ? "danger" : "primary"}
            disabled={!matches}
            loading={pending}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <div className={styles.message}>{message}</div>
        {requireText !== undefined ? (
          <div className={styles.confirmField}>
            <label htmlFor={inputId} className={styles.label}>
              Type {requireText} to confirm
            </label>
            <TextInput
              id={inputId}
              value={typed}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void confirm();
                }
              }}
            />
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
