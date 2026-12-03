"use client";

import { useEffect, useReducer, useRef } from "react";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { Button } from "@/components/ui/Button";
import {
  answeredCount,
  buildAnswers,
  initQuizState,
  isLastQuestion,
  quizReducer,
  unansweredIndexes,
  type QuizAction,
} from "@/lib/practice/quizState";
import type { Answers, QuizResult, QuizView } from "@/lib/practice/types";
import { Navigator } from "./Navigator";
import { ProgressCard } from "./ProgressCard";
import { QuestionView } from "./QuestionView";
import { QuizResultsView } from "./QuizResultsView";
import { ReviewSummary, UnansweredConfirm } from "./ReviewDialogs";
import styles from "./QuizPlayer.module.css";

export type QuizPlayerProps = {
  quiz: QuizView;
  submit: (answers: Answers) => Promise<QuizResult>;
  onFinished?: (result: QuizResult) => void;
  resumeAnswers?: Answers;
  onAnswersChange?: (answers: Answers) => void;
};

// The quiz screen (Contract 7.4). The parent supplies `submit`, so the same player serves the standalone page and
// the course viewer. Mount it with key={quiz.id}. Answer keys never reach this component before the result.
export function QuizPlayer({
  quiz,
  submit,
  onFinished,
  resumeAnswers,
  onAnswersChange,
}: QuizPlayerProps) {
  const [state, dispatch] = useReducer(quizReducer, quiz, (q) => initQuizState(q, resumeAnswers));
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const question = quiz.questions[state.index];
  const answered = answeredCount(state);
  const unanswered = unansweredIndexes(state);
  const total = state.questionIds.length;
  const busy = state.phase === "submitting";
  const last = isLastQuestion(state);

  // After the user moves to another question, focus lands on its heading (not on first render).
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [state.index]);

  const act = (action: QuizAction) => {
    if (action.type === "goto" || action.type === "next" || action.type === "back")
      moved.current = true;
    const next = quizReducer(state, action);
    dispatch(action);
    if (action.type === "select" && next !== state) onAnswersChange?.(buildAnswers(next)); // QZ-6, QZ-17
  };

  const doSubmit = () => {
    if (state.phase !== "answering") return; // a double click sends one request
    const answers = buildAnswers(state);
    dispatch({ type: "submit_start" });
    submit(answers)
      .then((result) => {
        dispatch({ type: "submit_ok", result });
        onFinished?.(result);
      })
      .catch((error: unknown) => dispatch({ type: "submit_failed", error }));
  };

  // "Submit Quiz" in the side card: straight through when everything is answered, otherwise confirm first (QZ-5).
  const requestSubmit = () => (unanswered.length > 0 ? act({ type: "open_confirm" }) : doSubmit());

  if (state.phase === "submitted" && state.result) {
    return <QuizResultsView quiz={quiz} result={state.result} />;
  }
  if (!question) return null;

  return (
    <div className={styles.layout} aria-busy={busy}>
      <section className={styles.card} aria-label="Quiz">
        <p className={styles.caption}>{quiz.title}</p>
        <QuestionView
          key={question.id}
          question={question}
          number={state.index + 1}
          total={total}
          selected={state.answers[question.id] ?? null}
          disabled={busy}
          headingRef={heading}
          onSelect={(optionId) => act({ type: "select", questionId: question.id, optionId })}
          onEnter={() => (last ? act({ type: "open_summary" }) : act({ type: "next" }))}
        />
        <Navigator state={state} onGoto={(i) => act({ type: "goto", index: i })} />
        {state.error ? (
          <ErrorPanel
            info={state.error}
            onRetry={doSubmit}
            retrying={busy}
            lead="Your quiz wasn’t submitted. Your answers are kept."
          />
        ) : null}
        <div className={styles.actions}>
          <div className={styles.step}>
            <Button
              variant="secondary"
              onClick={() => act({ type: "back" })}
              disabled={state.index === 0 || busy}
            >
              Back
            </Button>
            {last ? null : (
              <Button variant="secondary" onClick={() => act({ type: "next" })} disabled={busy}>
                Next
              </Button>
            )}
          </div>
          {last ? (
            <Button variant="primary" onClick={() => act({ type: "open_summary" })} disabled={busy}>
              Review & Submit
            </Button>
          ) : null}
        </div>
      </section>

      <ProgressCard answered={answered} total={total} busy={busy} onSubmit={requestSubmit} />

      <ReviewSummary
        open={state.dialog === "summary"}
        total={total}
        unanswered={unanswered}
        busy={busy}
        onJump={(i) => act({ type: "goto", index: i })}
        onClose={() => act({ type: "close_dialog" })}
        onSubmit={doSubmit}
      />
      <UnansweredConfirm
        open={state.dialog === "confirm"}
        unanswered={unanswered.length}
        onConfirm={doSubmit}
        onCancel={() => act({ type: "close_dialog" })}
      />
    </div>
  );
}
