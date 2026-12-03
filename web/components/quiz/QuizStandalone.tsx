"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { IconWarning } from "@/components/ui/icons";
import { submitStandaloneQuiz } from "@/lib/practice/sandboxApi";
import {
  reviewInChatHref,
  topicBreakdown,
  weakAreasQuizHref,
  weakTopics,
} from "@/lib/practice/results";
import { loadQuizAnswers } from "@/lib/practice/storage";
import type { Answers, QuizResult, QuizView } from "@/lib/practice/types";
import { useQuiz } from "@/lib/stores/quiz";
import { QuizPlayer } from "./QuizPlayer";
import styles from "./QuizStandalone.module.css";

// The /quiz page around QuizPlayer: it supplies `submit` (POST /v1/quiz/{id}/submit with an Idempotency-Key),
// restores selections after a refresh and adds the follow-up actions under the results.
export function QuizStandalone({
  quiz,
  replaced,
  gone,
  onLoadCurrent,
  onGone,
}: {
  quiz: QuizView;
  replaced: boolean;
  gone: boolean;
  onLoadCurrent: () => void;
  onGone: () => void;
}) {
  const [result, setResult] = useState<QuizResult | null>(null);
  // Read once, without writing to the store while rendering; the effect below registers the quiz as active.
  const [resume] = useState<Answers | undefined>(
    () => useQuiz.getState().quizzes[quiz.id]?.answers ?? loadQuizAnswers(quiz.id) ?? undefined,
  );
  const dirty = useQuiz((s) => s.hasUnsavedWork());

  useEffect(() => {
    useQuiz.getState().initQuiz(quiz.id);
  }, [quiz.id]);

  // Leaving a half-answered quiz asks first (UX-4).
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const submit = async (answers: Answers): Promise<QuizResult> => {
    const store = useQuiz.getState();
    const key = store.submitKeyFor(quiz.id);
    try {
      const r = await submitStandaloneQuiz(quiz, answers, key);
      useQuiz.getState().clearSubmitKey(quiz.id);
      useQuiz.getState().markSubmitted(quiz.id);
      return r;
    } catch (err) {
      // A server answer ends this attempt; a lost connection keeps the key so a retry is the same submit (EPH-6).
      if (err instanceof ApiError) {
        useQuiz.getState().clearSubmitKey(quiz.id);
        if (err.status === 404) onGone();
      }
      throw err;
    }
  };

  const topics = result ? weakTopics(topicBreakdown(quiz, result)) : [];
  const locked = replaced && result === null;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{result ? "Quiz results" : "Quiz"}</h1>
      {locked ? (
        <div className={styles.banner} role="alert">
          <IconWarning size={20} />
          <p className={styles.bannerText}>
            {gone
              ? "This quiz is no longer active. It was replaced or has expired."
              : "This quiz was replaced in another tab or device."}
          </p>
          <Button variant="primary" size="sm" onClick={onLoadCurrent}>
            {gone ? "Back to the current state" : "Load current quiz"}
          </Button>
        </div>
      ) : null}
      {result ? (
        <div className={styles.actions}>
          <Link href={weakAreasQuizHref(topics, quiz.title)} className={styles.primary}>
            {topics.length > 0 ? "Generate a quiz on weak areas" : "Generate another quiz"}
          </Link>
          <Link href={reviewInChatHref(topics, quiz.title)} className={styles.secondary}>
            Review in Chat
          </Link>
        </div>
      ) : null}
      <div inert={locked} className={locked ? styles.locked : undefined}>
        <QuizPlayer
          key={quiz.id}
          quiz={quiz}
          submit={submit}
          onFinished={setResult}
          {...(resume ? { resumeAnswers: resume } : {})}
          onAnswersChange={(answers) => useQuiz.getState().setAnswers(quiz.id, answers)}
        />
      </div>
    </div>
  );
}
