import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./LinkButton.module.css";

type Props = {
  href: string;
  variant?: "primary" | "secondary" | "accent";
  size?: "sm" | "md" | "lg";
  leftIcon?: ReactNode;
  ariaLabel?: string;
  children: ReactNode;
};

/** A link that looks like a pill button. The UI kit Button has no href, so navigation uses a real anchor. */
export function LinkButton({
  href,
  variant = "primary",
  size = "md",
  leftIcon,
  ariaLabel,
  children,
}: Props) {
  return (
    <Link
      href={href}
      className={`${styles.base} ${styles[variant]} ${styles[size]}`}
      aria-label={ariaLabel}
    >
      {leftIcon}
      {children}
    </Link>
  );
}
