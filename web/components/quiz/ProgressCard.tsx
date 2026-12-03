"use client";

import { Spinner } from "@/components/ui/Spinner";
import { ProgressRing } from "@/components/ui/ProgressRing";
import styles from "./ProgressCard.module.css";

// The dark side card (UX 6.5): ring, legend and Submit Quiz, then a short helper card.
export function ProgressCard({
  answered,
  total,
  busy,
  onSubmit,
}: {
  answered: number;
  total: number;
  busy: boolean;
  onSubmit: () => void;
}) {
  const left = total - answered;
  return (
    <aside className={styles.side} aria-label="Progress">
      <div className={styles.dark}>
        <p className={styles.caption}>Progress</p>
        <ProgressRing value={total === 0 ? 0 : Math.round((answered / total) * 100)} size={190}>
          <span className={styles.big}>
            {answered}/{total}
          </span>
          <span className={styles.small}>answered</span>
        </ProgressRing>
        <ul className={styles.legend} aria-label="Legend">
          <li>
            <span className={`${styles.swatch} ${styles.answered}`} />
            Answered
          </li>
          <li>
            <span className={`${styles.swatch} ${styles.current}`} />
            Current
          </li>
          <li>
            <span className={`${styles.swatch} ${styles.open}`} />
            Open
          </li>
        </ul>
        <div className={styles.submit}>
          <button
            type="button"
            className={styles.submitButton}
            onClick={onSubmit}
            disabled={busy}
            aria-busy={busy}
          >
            {busy ? <Spinner size={18} /> : null}
            Submit Quiz
          </button>
        </div>
      </div>
      <div className={styles.helper} aria-live="polite">
        <h2 className={styles.helperTitle}>
          {left === 0
            ? "All questions answered"
            : `${left} ${left === 1 ? "question" : "questions"} left`}
        </h2>
        <p className={styles.helperText}>
          You can change any answer before you submit. Your selections are saved while you navigate.
        </p>
      </div>
    </aside>
  );
}
