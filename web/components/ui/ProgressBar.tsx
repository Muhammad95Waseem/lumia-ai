import type { CSSProperties } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./ProgressBar.module.css";

function clamp(v: number): number {
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0;
}

/** Hatched track, Sun fill (Ink for subjects). The number is printed, never colour alone (UX-7). */
export function ProgressBar({
  value,
  label,
  tone = "sun",
}: {
  value: number;
  label?: string;
  tone?: "sun" | "ink";
}) {
  const pct = Math.round(clamp(value));
  const style: CSSProperties = { width: `${pct}%` };
  const outside = pct < 18;
  return (
    <div
      className={cx(styles.bar, styles[tone])}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      {...(label ? { "aria-label": label } : {})}
    >
      <div className={styles.fill} style={style}>
        {outside ? null : <span className={styles.inside}>{pct}%</span>}
      </div>
      {outside ? <span className={styles.outside}>{pct}%</span> : null}
    </div>
  );
}
