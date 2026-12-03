import type { ChangeEvent } from "react";
import { IconCheck } from "@/components/ui/icons";
import styles from "./Checkbox.module.css";

export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
  id,
  ...rest
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  return (
    <label className={styles.root} data-disabled={disabled || undefined}>
      <input
        {...rest}
        {...(id ? { id } : {})}
        className={styles.input}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          if (!disabled) onChange(e.target.checked);
        }}
      />
      <span className={styles.box}>
        <IconCheck size={16} />
      </span>
      <span className={styles.text}>{label}</span>
    </label>
  );
}
