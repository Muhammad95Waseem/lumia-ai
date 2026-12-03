"use client";

import { MarkdownView } from "@/components/markdown/MarkdownView";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Spinner } from "@/components/ui/Spinner";
import { feedbackNote, type SandboxState } from "@/lib/practice/sandboxState";
import styles from "./ReviewPanel.module.css";

// SBX-8: the review has its own progress and its own failure. Retry review never runs the code again.
export function ReviewPanel({
  state,
  source,
  onRetry,
}: {
  state: SandboxState;
  source: string;
  onRetry: () => void;
}) {
  const { review, submit } = state;
  const note = feedbackNote(state, source);

  if (!submit && review.status === "idle") {
    return <p className={styles.empty}>Submit your code to get a review.</p>;
  }

  return (
    <div className={styles.panel} aria-live="polite">
      {note ? <p className={styles.note}>{note}</p> : null}
      {review.status === "streaming" ? (
        <p className={styles.progress}>
          <Spinner size={16} />{" "}
          {review.stage
            ? `${review.stage.charAt(0).toUpperCase()}${review.stage.slice(1)}…`
            : `Reviewing submission #${submit?.submission_number ?? ""}…`}
        </p>
      ) : null}
      {review.text ? (
        <MarkdownView text={review.text} streaming={review.status === "streaming"} />
      ) : null}
      {review.status === "failed" && review.error ? (
        <div className={styles.failed}>
          <ErrorPanel
            info={review.error}
            lead="The review couldn’t be finished. Your test results are safe."
          />
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Retry review
          </Button>
        </div>
      ) : null}
      {review.status === "done" || review.text ? <Chip tone="neutral">AI-generated</Chip> : null}
    </div>
  );
}
