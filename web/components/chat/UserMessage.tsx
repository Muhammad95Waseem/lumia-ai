import styles from "./Messages.module.css";

// User text is plain text, never Markdown or HTML (SEC-6): React escapes it.
export function UserMessage({ content, pending = false }: { content: string; pending?: boolean }) {
  return (
    <div className={styles.userRow}>
      <p className={styles.user} data-pending={pending}>
        {content}
      </p>
    </div>
  );
}
