import { IconLock } from "@/components/ui/icons";
import { ROUTES } from "@/lib/routes";
import { LinkButton } from "./LinkButton";
import styles from "./CourseViewer.module.css";

/** Shown when `open` answers activity_locked (CRS-9). Explains why and offers the current step. */
export function LockedNotice({
  courseId,
  blockedBy,
}: {
  courseId: string;
  blockedBy: string | null;
}) {
  return (
    <div className={styles.notice} role="status">
      <IconLock size={28} />
      <h2 className={styles.noticeTitle}>This step is locked</h2>
      <p className={styles.noticeText}>
        {blockedBy ? `Complete “${blockedBy}” first.` : "Finish the earlier steps first."} Required
        steps can’t be skipped.
      </p>
      <LinkButton href={`${ROUTES.courses}/${courseId}`}>Go to your current step</LinkButton>
    </div>
  );
}
