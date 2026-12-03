import { ApiError } from "@/lib/api";

export type AppErrorInfo = {
  code: string;
  message: string;
  requestId: string | null;
  details: Record<string, unknown>;
  status: number | null;
  // The original error, so the UI can hand an ApiError to LimitNotice.
  source: unknown;
};

const FRIENDLY = new Map<string, string>([
  ["ai_busy", "AI is busy. Retry in a minute."],
  ["ai_unavailable", "The AI service isn’t responding. Try again in a moment."],
  ["ai_invalid_output", "The answer couldn’t be checked. Try again."],
  ["sandbox_busy", "Code execution is busy. Try again in a moment."],
  [
    "sandbox_unavailable",
    "Code execution is temporarily unavailable. Chat, quizzes and reading still work.",
  ],
  ["sandbox_error", "Code execution failed on our side. Try again."],
  ["network", "Couldn’t reach Lumia. Check your connection and try again."],
  ["stream_closed", "The connection closed before the answer finished. Try again."],
  ["internal_error", "Something went wrong on our side. Try again."],
]);

const RETRYABLE = new Set([
  "ai_busy",
  "ai_unavailable",
  "ai_invalid_output",
  "sandbox_busy",
  "sandbox_unavailable",
  "sandbox_error",
  "internal_error",
  "network",
  "stream_closed",
]);

export function friendlyMessage(code: string, serverMessage?: string | null): string {
  return (
    FRIENDLY.get(code) ??
    (serverMessage && serverMessage.length > 0 ? serverMessage : "Something went wrong. Try again.")
  );
}

export function isRetryable(code: string): boolean {
  return RETRYABLE.has(code);
}

export function infoFromCode(code: string, serverMessage?: string | null): AppErrorInfo {
  return {
    code,
    message: friendlyMessage(code, serverMessage),
    requestId: null,
    details: {},
    status: null,
    source: null,
  };
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

export function toErrorInfo(err: unknown): AppErrorInfo {
  if (err instanceof ApiError) {
    return {
      code: err.code,
      message: friendlyMessage(err.code, err.message),
      requestId: err.requestId,
      details: err.details,
      status: err.status,
      source: err,
    };
  }
  if (isAbortError(err)) return { ...infoFromCode("aborted"), source: err };
  if (err instanceof TypeError) return { ...infoFromCode("network"), source: err };
  return { ...infoFromCode("internal_error"), source: err };
}
