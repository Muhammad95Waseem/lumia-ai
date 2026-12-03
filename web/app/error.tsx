"use client";

import Link from "next/link";
import { useEffect } from "react";
import styles from "./system.module.css";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Only the digest is logged: it carries no user data and matches the server log entry.
    console.error("route_error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <main className={styles.page}>
      <div className={`glass ${styles.card}`} role="alert">
        <h1 className={styles.title}>Something went wrong</h1>
        <p className={styles.text}>
          We could not show this page. Your work is saved. Try again, or go back to Chat.
        </p>
        {error.digest ? <p className={styles.ref}>Reference: {error.digest}</p> : null}
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onClick={() => reset()}>
            Try again
          </button>
          <Link className={styles.btnQuiet} href="/chat">
            Go to Chat
          </Link>
        </div>
      </div>
    </main>
  );
}
