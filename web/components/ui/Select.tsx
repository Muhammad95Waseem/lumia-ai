import type { ChangeEvent } from "react";
import { IconChevronDown } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import styles from "./Select.module.css";

export function Select({
  value,
  onChange,
  options,
  invalid = false,
  "aria-label": ariaLabel,
  id,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  invalid?: boolean;
  "aria-label"?: string;
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  disabled?: boolean;
}) {
  return (
    <span className={styles.wrap}>
      <select
        {...rest}
        {...(id ? { id } : {})}
        {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
        className={cx(styles.select, invalid && styles.invalid)}
        value={value}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <span className={styles.chevron}>
        <IconChevronDown size={16} />
      </span>
    </span>
  );
}
