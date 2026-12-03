import type { ChangeEvent } from "react";
import { IconCheck } from "@/components/ui/icons";
import styles from "./Switch.module.css";

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
  id,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <label className={styles.root} data-disabled={disabled || undefined}>
      <input
        {...(id ? { id } : {})}
        className={styles.input}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.checked)}
      />
      <span className={styles.track}>
        <span className={styles.thumb}>
          <IconCheck size={14} />
        </span>
      </span>
      <span>{label}</span>
    </label>
  );
}
