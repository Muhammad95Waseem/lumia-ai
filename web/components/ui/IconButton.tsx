import type { ComponentProps, MouseEventHandler, ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./IconButton.module.css";

export type IconButtonProps = Omit<
  ComponentProps<"button">,
  "type" | "onClick" | "disabled" | "children" | "className" | "aria-label"
> & {
  label: string;
  icon: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  onClick?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  type?: "button" | "submit";
};

export function IconButton({
  label,
  icon,
  variant = "ghost",
  size = "md",
  onClick,
  disabled = false,
  type = "button",
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      className={cx(styles.button, styles[variant], styles[size])}
      disabled={disabled}
      {...(onClick ? { onClick } : {})}
    >
      {icon}
    </button>
  );
}
