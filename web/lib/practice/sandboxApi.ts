import { ApiError, api } from "@/lib/api";
import { streamSse, type SseEvent } from "@/lib/sse";
import type {
  Hint,
  Language,
  QuizResult,
  QuizView,
  RunResult,
  SolutionView,
  SubmitQuizRequest,
  SubmitResult,
  TaskView,
  Answers,
} from "./types";

export function runCode(args: {
  taskId: string;
  language: Language;
  source: string;
  signal?: AbortSignal;
}): Promise<RunResult> {
  return api<RunResult>("/v1/sandbox/run", {
    method: "POST",
    body: { task_id: args.taskId, language: args.language, source: args.source },
    ...(args.signal ? { signal: args.signal } : {}),
  });
}

export function submitCode(args: {
  taskId: string;
  language: Language;
  source: string;
  idempotencyKey: string;
}): Promise<SubmitResult> {
  return api<SubmitResult>("/v1/sandbox/submit", {
    method: "POST",
    body: { task_id: args.taskId, language: args.language, source: args.source },
    idempotencyKey: args.idempotencyKey,
  });
}

export function requestHint(taskId: string, level: number): Promise<Hint> {
  return api<Hint>("/v1/sandbox/hint", { method: "POST", body: { task_id: taskId, level } });
}

// Only called after the confirmation dialog of SBX-22.
export function revealSolution(taskId: string): Promise<SolutionView> {
  return api<SolutionView>("/v1/sandbox/solution", {
    method: "POST",
    body: { task_id: taskId, confirm: true },
  });
}

// The review of a stored submission. It never re-runs the code, so Retry review uses the same call (SBX-8).
export function streamReview(
  attemptId: string,
  onEvent: (e: SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamSse(
    "/v1/sandbox/review",
    { body: { attempt_id: attemptId }, ...(signal ? { signal } : {}) },
    onEvent,
  );
}

export function saveCourseDraft(
  courseId: string,
  activityId: string,
  content: string,
): Promise<void> {
  return api<void>(`/v1/courses/${courseId}/activities/${activityId}/draft`, {
    method: "PUT",
    body: { content },
  });
}

export function submitStandaloneQuiz(
  quiz: QuizView,
  answers: Answers,
  idempotencyKey: string,
): Promise<QuizResult> {
  const body: SubmitQuizRequest = { answers, started_at: quiz.started_at };
  return api<QuizResult>(`/v1/quiz/${quiz.id}/submit`, { method: "POST", body, idempotencyKey });
}

// 404 means "no active session": the page shows its empty state instead of an error (SBX-14).
async function loadActive<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  try {
    return await api<T>(path, signal ? { signal } : {});
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export const loadActiveTask = (signal?: AbortSignal): Promise<TaskView | null> =>
  loadActive<TaskView>("/v1/task/active", signal);
export const loadActiveQuiz = (signal?: AbortSignal): Promise<QuizView | null> =>
  loadActive<QuizView>("/v1/quiz/active", signal);
