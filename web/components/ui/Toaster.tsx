"use client";

import { useEffect } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { IconCheck, IconInfo, IconWarning, IconX } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import { useUi, type Toast } from "@/lib/stores/ui";
import styles from "./Toaster.module.css";

const LIFETIME_MS: Record<Toast["kind"], number> = { info: 5000, success: 5000, error: 9000 };

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useUi((s) => s.dismissToast);
  useEffect(() => {
    const t = setTimeout(() => dismiss(toast.id), LIFETIME_MS[toast.kind]);
    return () => clearTimeout(t);
  }, [toast.id, toast.kind, dismiss]);

  const Icon =
    toast.kind === "success" ? IconCheck : toast.kind === "error" ? IconWarning : IconInfo;
  return (
    <div className={cx(styles.toast, styles[toast.kind])}>
      <Icon size={18} />
      <p className={styles.text}>{toast.message}</p>
      <IconButton
        label="Dismiss"
        icon={<IconX size={16} />}
        size="sm"
        onClick={() => dismiss(toast.id)}
      />
    </div>
  );
}

/** Mounted once, in the shell. Errors are announced assertively, the rest politely (UX-9). */
export function Toaster() {
  const toasts = useUi((s) => s.toasts);
  const polite = toasts.filter((t) => t.kind !== "error");
  const errors = toasts.filter((t) => t.kind === "error");
  return (
    <div className={styles.region}>
      <div role="status" aria-live="polite" className={styles.stack}>
        {polite.map((t) => (
          <ToastItem key={t.id} toast={t} />
        ))}
      </div>
      <div role="alert" aria-live="assertive" className={styles.stack}>
        {errors.map((t) => (
          <ToastItem key={t.id} toast={t} />
        ))}
      </div>
    </div>
  );
}
