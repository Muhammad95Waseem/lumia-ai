import type { InputHTMLAttributes, Ref } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./Input.module.css";

export type TextInputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export function TextInput({ invalid = false, className, type = "text", ...rest }: TextInputProps) {
  return (
    <input
      {...rest}
      type={type}
      className={cx(styles.control, invalid && styles.invalid, className)}
      aria-invalid={invalid || rest["aria-invalid"] || undefined}
    />
  );
}
