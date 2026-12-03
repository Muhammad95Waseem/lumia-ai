import type { Metadata } from "next";
import Link from "next/link";
import styles from "../system.module.css";

export const metadata: Metadata = { title: "Terms of Use" };

/** Placeholder. The project owner must replace this text with the approved Terms of Use before launch. */
export default function Page() {
  return (
    <main className={styles.page}>
      <div className={`glass ${styles.card}`}>
        <h1 className={styles.title}>Terms of Use</h1>
        <p className={styles.text}>
          This page is a placeholder. The approved text for Lumia AI has not been added yet.
        </p>
        <div className={styles.actions}>
          <Link className={styles.btn} href="/signup">
            Back to sign up
          </Link>
        </div>
      </div>
    </main>
  );
}
