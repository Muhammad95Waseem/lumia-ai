"use client";

import { useEffect, useRef } from "react";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Chip } from "@/components/ui/Chip";
import { IconCheck, IconX } from "@/components/ui/icons";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { ProgressRing } from "@/components/ui/ProgressRing";
import { countsLine, reviewRows, scoreLine, topicBreakdown } from "@/lib/practice/results";
import type { QuizResult, QuizView } from "@/lib/practice/types";
import styles from "./QuizResultsView.module.css";

// QZ-12: the summary first, then the question-by-question review. Keys and explanations exist only in `result`,
// so they appear here after submission and never before (QZ-4).
export function QuizResultsView({ quiz, result }: { quiz: QuizView; result: QuizResult }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const topics = topicBreakdown(quiz, result);
  const rows = reviewRows(quiz, result);

  // Move focus to the results so a keyboard or screen-reader user lands on them.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <div className={styles.results}>
      <section className={styles.summary} aria-labelledby="quiz-results-title">
        <div className={styles.ring}>
          <ProgressRing value={result.percent} size={240}>
            <span className={styles.percent}>{result.percent}%</span>
            <span className={styles.of}>{scoreLine(result)}</span>
          </ProgressRing>
        </div>
        <div className={styles.copy}>
          <h2 id="quiz-results-title" className={styles.title} ref={heading} tabIndex={-1}>
            Results for “{quiz.title}”
          </h2>
          <p className={styles.counts}>{countsLine(result)}</p>
          {topics.length > 0 ? (
            <ul className={styles.topics} aria-label="Score by topic">
              {topics.map((t) => (
                <li key={t.topic} className={styles.topic}>
                  <span className={styles.topicName}>
                    {t.topic} · {t.correct}/{t.total}
                  </span>
                  <ProgressBar
                    value={t.percent}
                    label={`${t.topic}: ${t.correct} of ${t.total} correct`}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <ol className={styles.review} aria-label="Question review">
        {rows.map((row) => (
          <li key={row.questionId} className={styles.row} data-status={row.status}>
            <details open={row.status !== "correct"}>
              <summary className={styles.summaryLine}>
                <span className={styles.rowTitle}>Question {row.number}</span>
                {row.status === "correct" ? (
                  <Chip tone="success">
                    <IconCheck size={14} /> Correct
                  </Chip>
                ) : row.status === "incorrect" ? (
                  <Chip tone="danger">
                    <IconX size={14} /> Incorrect
                  </Chip>
                ) : (
                  <Chip tone="neutral">Unanswered</Chip>
                )}
              </summary>
              <div className={styles.detail}>
                <MarkdownView text={row.prompt} />
                <p className={styles.answer}>
                  Your answer:{" "}
                  <strong>
                    {row.selected ? `${row.selected.label}) ${row.selected.text}` : "No answer"}
                  </strong>
                </p>
                {row.status !== "correct" && row.correct ? (
                  <p className={styles.answer}>
                    Correct answer: <strong>{`${row.correct.label}) ${row.correct.text}`}</strong>
                  </p>
                ) : null}
                <div className={styles.explanation}>
                  <p className={styles.label}>Explanation</p>
                  <MarkdownView text={row.explanation} />
                </div>
              </div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}
