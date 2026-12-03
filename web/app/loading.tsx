import styles from "./system.module.css";

export default function Loading() {
  return (
    <main className={styles.page} aria-busy="true">
      <div role="status" aria-live="polite">
        <div className={styles.spinner} aria-hidden="true" />
        <span className="visually-hidden">Loading</span>
      </div>
    </main>
  );
}
