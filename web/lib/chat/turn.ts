import type { DonePayload } from "./events";
import { infoFromCode, type AppErrorInfo } from "./errors";
import type { RecoverResult } from "./recover";
import type { Mode } from "./types";

// A "turn" is one prompt and the reply being received for it. It lives in the chat store (UI state only).
export const NEW_KEY = "new";

export type TurnStatus = "sending" | "streaming" | "recovering" | "done" | "stopped" | "failed";

export type Turn = {
  key: string;
  sessionId: string | null;
  clientMessageId: string;
  content: string;
  modes: Mode[];
  status: TurnStatus;
  stage: string | null;
  text: string;
  error: AppErrorInfo | null;
  done: DonePayload | null;
};

export type TurnAction =
  | { type: "stage"; stage: string }
  | { type: "tokens"; text: string }
  | { type: "done"; payload: DonePayload }
  | { type: "error"; error: AppErrorInfo }
  | { type: "stop" }
  | { type: "closed" }
  | { type: "recovered"; result: RecoverResult }
  | { type: "retry" };

export function newTurn(args: {
  key: string;
  sessionId: string | null;
  clientMessageId: string;
  content: string;
  modes: Mode[];
}): Turn {
  return { ...args, status: "sending", stage: null, text: "", error: null, done: null };
}

export function isLive(status: TurnStatus): boolean {
  return status === "sending" || status === "streaming" || status === "recovering";
}

export function isReceiving(status: TurnStatus): boolean {
  return status === "sending" || status === "streaming";
}

export function turnReducer(turn: Turn, action: TurnAction): Turn {
  switch (action.type) {
    case "stage":
      return isLive(turn.status) ? { ...turn, stage: action.stage } : turn;
    case "tokens":
      return isReceiving(turn.status)
        ? { ...turn, status: "streaming", text: turn.text + action.text }
        : turn;
    case "done":
      return isLive(turn.status)
        ? { ...turn, status: "done", stage: null, done: action.payload, error: null }
        : turn;
    case "error":
      return isLive(turn.status)
        ? { ...turn, status: "failed", stage: null, error: action.error }
        : turn;
    case "stop":
      return isLive(turn.status) ? { ...turn, status: "stopped", stage: null } : turn;
    case "closed":
      return isReceiving(turn.status) ? { ...turn, status: "recovering" } : turn;
    case "recovered":
      return turn.status === "recovering" ? applyRecovered(turn, action.result) : turn;
    case "retry":
      return turn.status === "failed"
        ? { ...turn, status: "sending", stage: null, text: "", error: null, done: null }
        : turn;
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

function applyRecovered(turn: Turn, result: RecoverResult): Turn {
  switch (result.kind) {
    case "done":
      return { ...turn, status: "done", stage: null, done: null };
    case "stopped":
      return { ...turn, status: "stopped", stage: null };
    case "failed":
      return {
        ...turn,
        status: "failed",
        stage: null,
        error: infoFromCode(result.code ?? "ai_unavailable"),
      };
    case "missing":
      return {
        ...turn,
        status: "failed",
        stage: null,
        error: {
          ...infoFromCode("stream_closed"),
          message: "Your message may not have been saved. Retry to send it again.",
        },
      };
    case "running":
      return turn;
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
