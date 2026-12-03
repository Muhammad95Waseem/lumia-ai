"use client";

import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import styles from "./ReviewDialogs.module.css";

// "Review & Submit" on the last question: the summary lists unanswered questions as jump links (QZ-5).
export function ReviewSummary({
  open,
  total,
  unanswered,
  busy,
  onJump,
  onClose,
  onSubmit,
}: {
  open: boolean;
  total: number;
  unanswered: number[];
  busy: boolean;
  onJump: (index: number) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Modal
      open={open}
      title="Review & Submit"
      onClose={onClose}
      size="md"
      footer={
        <div className={styles.footer}>
          <Button variant="secondary" onClick={onClose}>
            Keep reviewing
          </Button>
          <Button variant="primary" onClick={onSubmit} loading={busy}>
            Submit quiz
          </Button>
        </div>
      }
    >
      <p className={styles.lead}>
        {unanswered.length === 0
          ? `All ${total} questions are answered.`
          : `${unanswered.length} of ${total} ${unanswered.length === 1 ? "question is" : "questions are"} unanswered. Unanswered questions count as incorrect.`}
      </p>
      {unanswered.length > 0 ? (
        <ul className={styles.jumps} aria-label="Unanswered questions">
          {unanswered.map((i) => (
            <li key={i}>
              <button type="button" className={styles.jump} onClick={() => onJump(i)}>
                Question {i + 1}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Modal>
  );
}

// "Submit Quiz" with questions left open: say how many (UX 6.5).
export function UnansweredConfirm({
  open,
  unanswered,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  unanswered: number;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      title="Submit with unanswered questions?"
      message={`${unanswered} ${unanswered === 1 ? "question is" : "questions are"} unanswered and will count as incorrect. Answers are final once you submit.`}
      confirmLabel="Submit anyway"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
