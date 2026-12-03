import { ApiError } from "@/lib/api";
import { MSG } from "@/lib/messages";
import { Button } from "@/components/ui/Button";
import { IconRefresh, IconWarning } from "@/components/ui/icons";
import styles from "./ErrorState.module.css";

function describe(error: unknown): { title: string; message: string; ref: string | null } {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.code === "network_error") {
      return { title: "You appear to be offline", message: MSG.network, ref: null };
    }
    if (error.status === 401) {
      return { title: "Session ended", message: MSG.sessionExpired, ref: null };
    }
    if (error.status === 403) {
      return { title: "No access", message: "You do not have access to this.", ref: null };
    }
    if (error.status === 404) {
      return { title: "Not found", message: "We could not find what you asked for.", ref: null };
    }
    if (error.status === 429) {
      return {
        title: "Too many requests",
        message: "Wait a moment and try again.",
        ref: error.requestId,
      };
    }
    if (error.status >= 500) {
      return { title: "Something went wrong", message: MSG.generic, ref: error.requestId };
    }
    return { title: "Could not complete that", message: error.message, ref: error.requestId };
  }
  return { title: "Something went wrong", message: MSG.generic, ref: null };
}

/** Reads ApiError status and code. Server text is shown only for 4xx; 5xx never leaks details. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { title, message, ref } = describe(error);
  return (
    <div className={styles.root} role="alert">
      <span className={styles.icon}>
        <IconWarning size={24} />
      </span>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.message}>{message}</p>
      {ref ? <p className={styles.ref}>Reference: {ref}</p> : null}
      {onRetry ? (
        <Button variant="secondary" leftIcon={<IconRefresh size={16} />} onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
