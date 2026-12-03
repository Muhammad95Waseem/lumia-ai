// sessionStorage helpers (SD6: reading scroll and quiz answers are kept per tab). Browser only, always guarded.
import { isRow } from "./rows";

export const scrollKey = (activityId: string): string => `lumia:course-scroll:${activityId}`;
export const quizAnswersKey = (activityId: string): string => `lumia:course-quiz:${activityId}`;

export function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Storage can be full or blocked; losing a scroll position is acceptable (UX-4 needs no warning).
  }
}

export function removeSession(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

export function readScrollFraction(activityId: string): number | null {
  const raw = readSession(scrollKey(activityId));
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export type QuizAnswers = Record<string, string | null>;

export function readQuizAnswers(activityId: string): QuizAnswers | undefined {
  const raw = readSession(quizAnswersKey(activityId));
  if (raw === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRow(parsed)) return undefined;
    const answers: QuizAnswers = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" || value === null) answers[key] = value;
    }
    return answers;
  } catch {
    return undefined;
  }
}

export function writeQuizAnswers(activityId: string, answers: QuizAnswers): void {
  writeSession(quizAnswersKey(activityId), JSON.stringify(answers));
}
