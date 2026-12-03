import type { Ref, TextareaHTMLAttributes } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./Input.module.css";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
};

export function Textarea({ invalid = false, className, rows = 4, ...rest }: TextareaProps) {
  return (
    <textarea
      {...rest}
      rows={rows}
      className={cx(styles.control, styles.area, invalid && styles.invalid, className)}
      aria-invalid={invalid || rest["aria-invalid"] || undefined}
    />
  );
}
