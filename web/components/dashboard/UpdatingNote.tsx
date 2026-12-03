import { Chip } from "@/components/ui/Chip";
import { Spinner } from "@/components/ui/Spinner";
import type { MatchingState } from "@/lib/dashboard/types";
import styles from "./dashboard.module.css";

export const UPDATING_TEXT =
  "New activity is being matched to your topics. Progress will update automatically.";
export const DEAD_TEXT = "Couldn’t match recent activity yet";

/** DSH-T4: the "Updating" chip, or the neutral message when a match job was dead-lettered. */
export function UpdatingNote({ matching }: { matching: MatchingState }) {
  if (matching.pending > 0) {
    return (
      <span>
        <Chip tone="neutral">
          <span className={styles.chipLine}>
            <Spinner size={12} /> Updating
          </span>
        </Chip>
        <span className={styles.srOnly}>{UPDATING_TEXT}</span>
      </span>
    );
  }
  if (matching.dead > 0) return <span className={styles.hintText}>{DEAD_TEXT}</span>;
  return null;
}
