"use client";

import { navigatorStatus, type NavStatus, type QuizState } from "@/lib/practice/quizState";
import styles from "./Navigator.module.css";

const WORDS: Record<NavStatus, string> = {
  current: "current",
  answered: "answered",
  open: "not answered",
};

// QZ-5: numbered circles, answered / current / open. A click jumps to that question.
export function Navigator({
  state,
  onGoto,
}: {
  state: Pick<QuizState, "questionIds" | "answers" | "index">;
  onGoto: (i: number) => void;
}) {
  return (
    <nav aria-label="Question navigator" className={styles.nav}>
      <p className={styles.caption}>Question navigator</p>
      <ol className={styles.list}>
        {state.questionIds.map((id, i) => {
          const status = navigatorStatus(state, i);
          return (
            <li key={id}>
              <button
                type="button"
                className={`${styles.dot} ${styles[status] ?? ""}`}
                aria-label={`Question ${i + 1}, ${WORDS[status]}`}
                aria-current={status === "current" ? "step" : undefined}
                onClick={() => onGoto(i)}
              >
                {i + 1}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
