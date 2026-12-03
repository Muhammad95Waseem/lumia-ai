import { toErrorInfo, type AppErrorInfo } from "@/lib/chat/errors";
import type { Answers, QuizResult, QuizView } from "./types";

export type QuizDialog = "none" | "summary" | "confirm";

export type QuizState = {
  questionIds: string[];
  optionIds: Record<string, string[]>;
  index: number;
  answers: Answers;
  phase: "answering" | "submitting" | "submitted";
  dialog: QuizDialog;
  result: QuizResult | null;
  error: AppErrorInfo | null;
};

export type QuizAction =
  | { type: "select"; questionId: string; optionId: string }
  | { type: "goto"; index: number }
  | { type: "next" }
  | { type: "back" }
  | { type: "open_summary" }
  | { type: "open_confirm" }
  | { type: "close_dialog" }
  | { type: "submit_start" }
  | { type: "submit_ok"; result: QuizResult }
  | { type: "submit_failed"; error: unknown };

// Resumed answers are cleaned: unknown question ids or option ids are dropped, so a stale copy cannot break a submit.
export function sanitizeAnswers(quiz: QuizView, resume: Answers | undefined): Answers {
  const out: Answers = {};
  for (const q of quiz.questions) {
    const picked = resume?.[q.id] ?? null;
    out[q.id] = picked !== null && q.options.some((o) => o.id === picked) ? picked : null;
  }
  return out;
}

export function firstUnansweredIndex(ids: readonly string[], answers: Answers): number {
  const i = ids.findIndex((id) => answers[id] === null || answers[id] === undefined);
  return i === -1 ? 0 : i;
}

export function initQuizState(quiz: QuizView, resume?: Answers): QuizState {
  const answers = sanitizeAnswers(quiz, resume);
  const questionIds = quiz.questions.map((q) => q.id);
  return {
    questionIds,
    optionIds: Object.fromEntries(quiz.questions.map((q) => [q.id, q.options.map((o) => o.id)])),
    index: resume ? firstUnansweredIndex(questionIds, answers) : 0, // QZ-16: back to where the user stopped
    answers,
    phase: "answering",
    dialog: "none",
    result: null,
    error: null,
  };
}

export function answeredCount(state: Pick<QuizState, "questionIds" | "answers">): number {
  return state.questionIds.filter(
    (id) => state.answers[id] !== null && state.answers[id] !== undefined,
  ).length;
}

export function unansweredIndexes(state: Pick<QuizState, "questionIds" | "answers">): number[] {
  return state.questionIds.flatMap((id, i) =>
    state.answers[id] === null || state.answers[id] === undefined ? [i] : [],
  );
}

export type NavStatus = "current" | "answered" | "open";

export function navigatorStatus(
  state: Pick<QuizState, "questionIds" | "answers" | "index">,
  i: number,
): NavStatus {
  if (i === state.index) return "current";
  const id = state.questionIds[i];
  return id !== undefined && state.answers[id] !== null && state.answers[id] !== undefined
    ? "answered"
    : "open";
}

export function isLastQuestion(state: Pick<QuizState, "questionIds" | "index">): boolean {
  return state.index >= state.questionIds.length - 1;
}

// The submit body always lists every question, with null for the unanswered ones (QZ-10).
export function buildAnswers(state: Pick<QuizState, "questionIds" | "answers">): Answers {
  return Object.fromEntries(state.questionIds.map((id) => [id, state.answers[id] ?? null]));
}

const clamp = (i: number, length: number) => Math.min(Math.max(i, 0), Math.max(length - 1, 0));

export function quizReducer(state: QuizState, action: QuizAction): QuizState {
  const editable = state.phase === "answering";
  switch (action.type) {
    case "select": {
      const options = state.optionIds[action.questionId];
      if (!editable || !options || !options.includes(action.optionId)) return state;
      return { ...state, answers: { ...state.answers, [action.questionId]: action.optionId } };
    }
    case "goto":
      return editable
        ? { ...state, index: clamp(action.index, state.questionIds.length), dialog: "none" }
        : state;
    case "next":
      return editable
        ? { ...state, index: clamp(state.index + 1, state.questionIds.length) }
        : state;
    case "back":
      return editable
        ? { ...state, index: clamp(state.index - 1, state.questionIds.length) }
        : state;
    case "open_summary":
      return editable ? { ...state, dialog: "summary" } : state;
    case "open_confirm":
      return editable ? { ...state, dialog: "confirm" } : state;
    case "close_dialog":
      return { ...state, dialog: "none" };
    case "submit_start":
      return editable ? { ...state, phase: "submitting", dialog: "none", error: null } : state;
    case "submit_ok":
      return state.phase === "submitting"
        ? { ...state, phase: "submitted", result: action.result, error: null }
        : state;
    case "submit_failed":
      return state.phase === "submitting"
        ? { ...state, phase: "answering", error: toErrorInfo(action.error) }
        : state;
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}
