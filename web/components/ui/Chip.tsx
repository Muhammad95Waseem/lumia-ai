import type { ReactNode } from "react";
import { IconX } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import styles from "./Chip.module.css";

export type Tone = "neutral" | "sun" | "success" | "warning" | "danger";

/** A status chip must carry an icon or text as well as colour (UX-7): pass an icon in children. */
export function Chip({
  tone = "neutral",
  onRemove,
  children,
}: {
  tone?: Tone;
  onRemove?: () => void;
  children: ReactNode;
}) {
  return (
    <span className={cx(styles.chip, styles[tone])}>
      {children}
      {onRemove ? (
        <button type="button" className={styles.remove} aria-label="Remove" onClick={onRemove}>
          <IconX size={14} />
        </button>
      ) : null}
    </span>
  );
}
