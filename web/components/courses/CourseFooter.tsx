import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import styles from "./CourseViewer.module.css";

export type FooterAction = {
  label: string;
  disabled: boolean;
  loading?: boolean;
  onClick: () => void;
};
export type FooterStatus =
  { kind: "saving" } | { kind: "error"; message: string; onRetry: () => void };

type Props = {
  stepText: string; // "Step 7 of 20"
  percent: number; // server CourseProgress.percent, never computed here
  hint?: string | undefined;
  status?: FooterStatus | null;
  left?: ReactNode;
  action: FooterAction | null;
};

/** Persistent footer (CRS-7, CRS-8): step and percent on the left, the single progression button on the right. */
export function CourseFooter({ stepText, percent, hint, status = null, left, action }: Props) {
  return (
    <footer className={styles.footer}>
      <div className={styles.progress}>
        <div className={styles.progressText}>
          <span>{stepText}</span>
          <span>{percent}%</span>
        </div>
        <div
          className={styles.pill}
          role="progressbar"
          aria-label="Course progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div className={styles.pillFill} style={{ width: `${percent}%` }} />
        </div>
      </div>

      <div className={styles.middle} aria-live="polite">
        {status?.kind === "saving" ? (
          <span className={styles.statusLine}>
            <Spinner size={16} /> Saving your progress…
          </span>
        ) : status?.kind === "error" ? (
          <span className={styles.statusLine} role="alert">
            {status.message}
            <Button variant="secondary" size="sm" onClick={status.onRetry}>
              Retry save
            </Button>
          </span>
        ) : hint ? (
          <span className={styles.hint}>{hint}</span>
        ) : null}
        {left}
      </div>

      {action ? (
        <Button
          variant="primary"
          size="lg"
          disabled={action.disabled}
          loading={action.loading ?? false}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ) : null}
    </footer>
  );
}
