"use client";
import type { ReactNode } from "react";
import styles from "./dashboard.module.css";

/** The yellow Accent button of the style tile (F-2). The UI kit Button has no accent variant. */
export function AccentButton({
  onClick,
  leftIcon,
  children,
  disabled = false,
}: {
  onClick: () => void;
  leftIcon?: ReactNode;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button type="button" className={styles.accent} onClick={onClick} disabled={disabled}>
      {leftIcon}
      {children}
    </button>
  );
}
