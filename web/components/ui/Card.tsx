import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import styles from "./Card.module.css";

export function Card({
  as: Tag = "div",
  padding = "md",
  interactive = false,
  children,
}: {
  as?: "div" | "section" | "article";
  padding?: "sm" | "md" | "lg";
  interactive?: boolean;
  children: ReactNode;
}) {
  return (
    <Tag className={cx("glass", styles.card, styles[padding], interactive && styles.interactive)}>
      {children}
    </Tag>
  );
}
