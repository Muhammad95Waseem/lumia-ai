import { Spinner } from "@/components/ui/Spinner";
import { cx } from "@/components/ui/cx";
import type { ComponentProps, MouseEventHandler, ReactNode } from "react";
import styles from "./Button.module.css";

export type ButtonProps = Omit<
  ComponentProps<"button">,
  "type" | "onClick" | "disabled" | "children" | "className"
> & {
  variant: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  disabled?: boolean;
  leftIcon?: ReactNode;
  type?: "button" | "submit" | "reset";
  onClick?: MouseEventHandler<HTMLButtonElement>;
  fullWidth?: boolean;
  children: ReactNode;
};

export function Button({
  variant,
  size = "md",
  loading = false,
  disabled = false,
  leftIcon,
  type = "button",
  onClick,
  fullWidth = false,
  children,
  ...rest
}: ButtonProps) {
  const blocked = disabled || loading;
  return (
    <button
      {...rest}
      type={type}
      className={cx(styles.button, styles[variant], styles[size], fullWidth && styles.full)}
      disabled={blocked}
      aria-busy={loading || undefined}
      {...(onClick ? { onClick } : {})}
    >
      {loading ? <Spinner size={16} label={null} /> : leftIcon}
      <span>{children}</span>
    </button>
  );
}
