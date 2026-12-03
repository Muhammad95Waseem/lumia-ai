"use client";
import { useRef, useState } from "react";
import { ErrorState } from "@/components/ui/ErrorState";
import { Button } from "@/components/ui/Button";
import { QuizPlayer } from "@/components/quiz/QuizPlayer";
import { ApiError, newIdempotencyKey } from "@/lib/api";
import { toast } from "@/lib/stores/ui";
import { openActivity, submitCourseQuiz } from "@/lib/courses/api";
import { useCompletion } from "@/lib/courses/useCompletion";
import { gateMessage, progressionLabel, quizPassed } from "@/lib/courses/status";
import {
  readQuizAnswers,
  quizAnswersKey,
  removeSession,
  writeQuizAnswers,
  type QuizAnswers,
} from "@/lib/courses/session";
import type { QuizResult } from "@/lib/courses/types";
import { CourseFooter } from "./CourseFooter";
import { useAdvance } from "./useAdvance";
import type { StageProps } from "./stageTypes";
import styles from "./CourseViewer.module.css";

export function QuizStage({ view: initialView, ctx }: StageProps) {
  const [view, setView] = useState(initialView);
  const [round, setRound] = useState(0);
  const [result, setResult] = useState<QuizResult | null>(null);
  const [reopening, setReopening] = useState(false);
  const [resume] = useState<QuizAnswers | undefined>(() => readQuizAnswers(initialView.id));
  const submitKey = useRef<string | null>(null);
  const completion = useCompletion(ctx.courseId, view.id);
  const advance = useAdvance(ctx.courseId);
  const threshold = ctx.activity.passThreshold;
  const saved = completion.state.kind === "saved" ? completion.state.progress : null;
  const confirmed = view.completed || saved !== null;
  const saving = completion.state.kind === "saving";
  const failedAttempt = result !== null && !quizPassed(result.percent, threshold);

  async function submit(answers: QuizAnswers): Promise<QuizResult> {
    // A retry after a network error reuses the key; a new attempt after a result gets a new one.
    submitKey.current ??= newIdempotencyKey();
    const next = await submitCourseQuiz(ctx.courseId, view.id, answers, submitKey.current);
    submitKey.current = null;
    removeSession(quizAnswersKey(view.id));
    setResult(next);
    // The server verifies the attempt before it completes the activity (CRS-18).
    if (quizPassed(next.percent, threshold)) void completion.run(next.attempt_id);
    return next;
  }

  async function retryQuiz(): Promise<void> {
    setReopening(true);
    try {
      setView(await openActivity(ctx.courseId, view.id)); // options come back re-shuffled (SD7)
      setResult(null);
      setRound((value) => value + 1);
    } catch (error) {
      toast(
        "error",
        error instanceof ApiError ? error.message : "Couldn’t reload the quiz. Try again.",
      );
    } finally {
      setReopening(false);
    }
  }

  async function onContinue(): Promise<void> {
    const progress = saved ?? (await completion.run(null));
    if (progress) advance(progress);
  }

  if (!view.quiz) return <ErrorState error={new Error("This quiz has no questions.")} />;

  return (
    <>
      <section className={`${styles.card} ${styles.embedded}`} aria-label={view.title}>
        <QuizPlayer
          key={round}
          quiz={view.quiz}
          submit={submit}
          {...(round === 0 && resume ? { resumeAnswers: resume } : {})}
          onAnswersChange={(answers) => writeQuizAnswers(view.id, answers)}
        />
      </section>
      <CourseFooter
        stepText={ctx.stepText}
        percent={ctx.percent}
        hint={
          confirmed
            ? undefined
            : failedAttempt
              ? `Not passed yet. ${gateMessage("quiz", threshold)}`
              : gateMessage("quiz", threshold)
        }
        status={
          completion.state.kind === "saving"
            ? { kind: "saving" }
            : completion.state.kind === "failed"
              ? {
                  kind: "error",
                  message: completion.state.message,
                  onRetry: () => void completion.retry(),
                }
              : null
        }
        left={
          failedAttempt && !confirmed ? (
            <Button
              variant="secondary"
              size="sm"
              loading={reopening}
              onClick={() => void retryQuiz()}
            >
              Retry quiz
            </Button>
          ) : null
        }
        action={{
          label: progressionLabel("quiz"),
          disabled: !confirmed || saving,
          onClick: () => void onContinue(),
        }}
      />
    </>
  );
}
