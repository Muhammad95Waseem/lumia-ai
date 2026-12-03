import type { ReactNode } from "react";
import styles from "./dashboard.module.css";

/** Frame of one Dashboard box (UX §6.7): glass card, or the dark card used for Upcoming Reminders. */
export function BoxFrame({
  title,
  actions,
  tone = "glass",
  children,
}: {
  title: string;
  actions?: ReactNode;
  tone?: "glass" | "dark";
  children: ReactNode;
}) {
  return (
    <section
      className={`${styles.box} ${tone === "dark" ? styles.boxDark : ""}`}
      aria-label={title}
    >
      <div className={styles.boxHead}>
        <h2 className={styles.boxTitle}>{title}</h2>
        {actions ? <div className={styles.boxActions}>{actions}</div> : null}
      </div>
      <div className={styles.boxBody}>{children}</div>
    </section>
  );
}
