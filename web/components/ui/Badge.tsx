import type { ReactNode } from "react";
import type { Tone } from "@/components/ui/Chip";
import { cx } from "@/components/ui/cx";
import styles from "./Badge.module.css";

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx(styles.badge, styles[tone])}>{children}</span>;
}
