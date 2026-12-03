import type { CSSProperties } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./Spinner.module.css";

/** `label: null` marks the spinner decorative (inside a button that announces its own state). */
export function Spinner({
  size = 20,
  label = "Loading",
}: {
  size?: number;
  label?: string | null;
}) {
  const style: CSSProperties = { width: size, height: size };
  return (
    <span
      className={cx(styles.spinner)}
      style={style}
      {...(label ? { role: "status", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}
