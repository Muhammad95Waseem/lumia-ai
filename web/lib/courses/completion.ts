import type { CourseProgress } from "./types";

// CRS-18 and UX-2: completion is shown only after the server confirmed it.
export type CompletionState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; progress: CourseProgress }
  | { kind: "failed"; message: string };

export type CompletionAction =
  | { type: "start" }
  | { type: "success"; progress: CourseProgress }
  | { type: "failure"; message: string };

export function completionReducer(
  state: CompletionState,
  action: CompletionAction,
): CompletionState {
  switch (action.type) {
    case "start":
      return state.kind === "saving" ? state : { kind: "saving" };
    case "success":
      return state.kind === "saving" ? { kind: "saved", progress: action.progress } : state;
    case "failure":
      return state.kind === "saving" ? { kind: "failed", message: action.message } : state;
  }
}

export const SAVE_FAILED_MESSAGE =
  "Couldn't save your progress. Check your connection and try again.";

export function saveErrorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error && "status" in error) {
    const { message } = error as { message: unknown };
    if (typeof message === "string" && message !== "") return message;
  }
  return SAVE_FAILED_MESSAGE;
}
