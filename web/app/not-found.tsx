import Link from "next/link";
import styles from "./system.module.css";

export default function NotFound() {
  return (
    <main className={styles.page}>
      <div className={`glass ${styles.card}`}>
        <p className={styles.code} aria-hidden="true">
          404
        </p>
        <h1 className={styles.title}>Page not found</h1>
        <p className={styles.text}>The page you are looking for does not exist or has moved.</p>
        <div className={styles.actions}>
          <Link className={styles.btn} href="/chat">
            Go to Chat
          </Link>
        </div>
      </div>
    </main>
  );
}
