"use client";

import "./globals.css";
import { useEffect } from "react";
import styles from "./system.module.css";

// Replaces the root layout when it fails, so it must render its own <html> and <body>.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("global_error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main className={styles.page}>
          <div className={`glass ${styles.card}`} role="alert">
            <h1 className={styles.title}>Something went wrong</h1>
            <p className={styles.text}>Lumia AI could not load. Try again in a moment.</p>
            {error.digest ? <p className={styles.ref}>Reference: {error.digest}</p> : null}
            <div className={styles.actions}>
              <button type="button" className={styles.btn} onClick={() => reset()}>
                Try again
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
