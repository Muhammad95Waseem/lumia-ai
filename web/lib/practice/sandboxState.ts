import { toErrorInfo, type AppErrorInfo } from "@/lib/chat/errors";
import type { Hint, RunResult, SolutionView, SubmitResult, TaskView } from "./types";

export type ReviewState = {
  status: "idle" | "streaming" | "done" | "failed";
  attemptId: string | null;
  stage: string | null;
  text: string;
  error: AppErrorInfo | null;
};

export type SandboxState = {
  job: "idle" | "running" | "submitting";
  run: RunResult | null;
  submit: SubmitResult | null;
  // Which of the two is the most recent: the case pills and the case view show that one.
  latest: "run" | "submit" | null;
  // The exact code that was submitted: results and the review belong to it, not to later edits (SBX-7).
  submittedSource: string | null;
  selectedCase: number;
  tab: "output" | "review";
  error: AppErrorInfo | null;
  review: ReviewState;
  hints: Hint[];
  hintLevel: number;
  solution: SolutionView | null;
  solutionViewed: boolean;
  submissions: number;
  reflectionDismissed: boolean;
};

export type SandboxAction =
  | { type: "run_start" }
  | { type: "run_ok"; result: RunResult }
  | { type: "submit_start" }
  | { type: "submit_ok"; result: SubmitResult; source: string }
  | { type: "job_failed"; error: unknown }
  | { type: "review_stage"; stage: string }
  | { type: "review_token"; text: string }
  | { type: "review_done" }
  | { type: "review_failed"; error: AppErrorInfo }
  | { type: "review_retry" }
  | { type: "select_case"; index: number }
  | { type: "set_tab"; tab: "output" | "review" }
  | { type: "hint_ok"; hint: Hint }
  | { type: "solution_ok"; solution: SolutionView }
  | { type: "dismiss_reflection" };

const IDLE_REVIEW: ReviewState = {
  status: "idle",
  attemptId: null,
  stage: null,
  text: "",
  error: null,
};

export function initialSandboxState(task: TaskView): SandboxState {
  return {
    job: "idle",
    run: null,
    submit: null,
    latest: null,
    submittedSource: null,
    selectedCase: 0,
    tab: "output",
    error: null,
    review: IDLE_REVIEW,
    hints: [],
    hintLevel: task.hint_level,
    solution: null,
    solutionViewed: task.solution_viewed,
    submissions: task.submissions,
    reflectionDismissed: false,
  };
}

export function sandboxReducer(state: SandboxState, action: SandboxAction): SandboxState {
  switch (action.type) {
    case "run_start":
      return state.job === "idle" ? { ...state, job: "running", error: null } : state;
    case "run_ok":
      return {
        ...state,
        job: "idle",
        run: action.result,
        latest: "run",
        error: null,
        tab: "output",
      };
    case "submit_start":
      return state.job === "idle" ? { ...state, job: "submitting", error: null } : state;
    case "submit_ok":
      return {
        ...state,
        job: "idle",
        submit: action.result,
        latest: "submit",
        submittedSource: action.source,
        submissions: action.result.submission_number,
        reflectionDismissed: false,
        tab: "output",
        error: null,
        review: action.result.review_pending
          ? {
              status: "streaming",
              attemptId: action.result.attempt_id,
              stage: null,
              text: "",
              error: null,
            }
          : { ...IDLE_REVIEW, attemptId: action.result.attempt_id },
      };
    case "job_failed":
      return { ...state, job: "idle", error: toErrorInfo(action.error) };
    case "review_stage":
      return state.review.status === "streaming"
        ? { ...state, review: { ...state.review, stage: action.stage } }
        : state;
    case "review_token":
      return state.review.status === "streaming"
        ? { ...state, review: { ...state.review, text: state.review.text + action.text } }
        : state;
    case "review_done":
      return state.review.status === "streaming"
        ? { ...state, review: { ...state.review, status: "done", stage: null } }
        : state;
    case "review_failed":
      return state.review.status === "streaming"
        ? {
            ...state,
            review: { ...state.review, status: "failed", stage: null, error: action.error },
          }
        : state;
    // Retry review starts the same stored submission again; nothing is executed (SBX-8).
    case "review_retry":
      return state.review.attemptId && state.review.status === "failed"
        ? {
            ...state,
            review: { ...state.review, status: "streaming", text: "", stage: null, error: null },
          }
        : state;
    case "select_case":
      return { ...state, selectedCase: action.index };
    case "set_tab":
      return { ...state, tab: action.tab };
    case "hint_ok":
      return {
        ...state,
        hints: [...state.hints.filter((h) => h.level !== action.hint.level), action.hint].sort(
          (a, b) => a.level - b.level,
        ),
        hintLevel: Math.max(state.hintLevel, action.hint.level),
      };
    case "solution_ok":
      return { ...state, solution: action.solution, solutionViewed: true };
    case "dismiss_reflection":
      return { ...state, reflectionDismissed: true };
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

// SBX-25: when the editor changed after Submit, say which submission the feedback refers to.
export function feedbackNote(
  state: Pick<SandboxState, "submit" | "submittedSource">,
  currentSource: string,
): string | null {
  if (!state.submit || state.submittedSource === null || state.submittedSource === currentSource)
    return null;
  return `Feedback refers to your submission #${state.submit.submission_number}`;
}

export const MAX_HINT_LEVEL = 4;

// SBX-21: one level at a time; null when all four were used.
export function nextHintLevel(hintLevel: number): number | null {
  return hintLevel >= MAX_HINT_LEVEL ? null : hintLevel + 1;
}

// SBX-22: the solution is offered after a submission, or after an explicit confirmation.
export function solutionNeedsConfirmation(submissions: number): boolean {
  return submissions < 1;
}

export function canSubmit(source: string): boolean {
  return source.trim() !== ""; // SBX-6
}

// The result the case pills describe: the most recent of Run and Submit.
export function latestResult(
  state: Pick<SandboxState, "run" | "submit" | "latest">,
): RunResult | SubmitResult | null {
  return state.latest === "submit" ? state.submit : state.latest === "run" ? state.run : null;
}

export const MAX_SOURCE_BYTES = 100_000; // SBX-17: 100 KB source cap

export function sourceBytes(source: string): number {
  return new TextEncoder().encode(source).length;
}
