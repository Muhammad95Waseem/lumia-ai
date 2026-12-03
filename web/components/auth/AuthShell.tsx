import type { ReactNode } from "react";
import { LumiaLogo } from "@/components/shell/LumiaLogo";
import { SkipLink } from "@/components/shell/SkipLink";
import styles from "./AuthShell.module.css";

/** Every auth page: no sidebar, wordmark and tagline always visible (AUTH-S8, AUTH-S9). */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <SkipLink />
      <aside className={styles.brand}>
        <LumiaLogo />
        <div className={styles.copy}>
          <p className={styles.tagline}>
            Where Progress is <span className={styles.accent}>Personal</span>
          </p>
          <p className={styles.support}>
            Chat, practise code, take quizzes and follow courses that adapt to you.
          </p>
        </div>
      </aside>
      <main id="main" className={styles.main} tabIndex={-1}>
        <div className={`glass ${styles.card}`}>{children}</div>
      </main>
    </div>
  );
}
