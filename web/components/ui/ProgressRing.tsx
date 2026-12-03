import type { CSSProperties, ReactNode } from "react";
import styles from "./ProgressRing.module.css";

function clamp(v: number): number {
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0;
}

/** SVG ring, Sun 400 round-cap fill. Default child is the value in Outfit 300 at 27% of the size. */
export function ProgressRing({
  value,
  size = 180,
  children,
}: {
  value: number;
  size?: number;
  children?: ReactNode;
}) {
  const pct = Math.round(clamp(value));
  const stroke = Math.max(8, Math.round(size * 0.09));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const box: CSSProperties = { width: size, height: size };
  const text: CSSProperties = { fontSize: Math.round(size * 0.27) };
  return (
    <div
      className={styles.ring}
      style={box}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className={styles.track}
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          fill="none"
        />
        <circle
          className={styles.fill}
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className={styles.center} style={text}>
        {children ?? <span>{pct}%</span>}
      </div>
    </div>
  );
}
