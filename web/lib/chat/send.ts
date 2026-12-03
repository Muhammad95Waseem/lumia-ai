import { api } from "@/lib/api";
import { streamSse, type SseEvent } from "@/lib/sse";
import { createClient } from "@/lib/supabase/browser";
import { useChat } from "@/lib/stores/chat";
import { abortTurn, dropController, moveController, registerController } from "./controllers";
import { infoFromCode, isAbortError, toErrorInfo } from "./errors";
import { parseDone } from "./events";
import { asString } from "./guards";
import { recoverGeneration, waitForGeneration, type RecoverResult } from "./recover";
import { createFrameBatcher, frameSchedule, sleep, waitUntilVisible } from "./timing";
import { NEW_KEY, type Turn } from "./turn";
import type { ChatSession, Mode, SendMessageRequest } from "./types";

export type SendDeps = {
  createSession: (signal: AbortSignal) => Promise<ChatSession>;
  stream: (
    path: string,
    init: { body: unknown; signal?: AbortSignal; idempotencyKey?: string },
    onEvent: (e: SseEvent) => void,
  ) => Promise<void>;
  recover: (sessionId: string, clientMessageId: string) => Promise<RecoverResult>;
  newId: () => string;
  schedule: (fn: () => void) => void;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  visible: (signal?: AbortSignal) => Promise<void>;
};

export const defaultSendDeps: SendDeps = {
  createSession: (signal) =>
    api<ChatSession>("/v1/chat/sessions", { method: "POST", body: {}, signal }),
  stream: streamSse,
  recover: (sessionId, clientMessageId) =>
    recoverGeneration(createClient(), sessionId, clientMessageId),
  newId: () => crypto.randomUUID(),
  schedule: frameSchedule,
  sleep,
  visible: waitUntilVisible,
};

export type SendCallbacks = {
  // The conversation row now exists: the page moves to /chat/<id> and the history list refreshes.
  onSessionCreated?: (sessionId: string) => void;
  // The turn reached a final state: the page calls router.refresh() to read the stored rows (TD 6.4).
  onSettled?: (info: { sessionId: string | null; status: Turn["status"] }) => void;
};

export type SendInput = {
  sessionId: string | null;
  content: string;
  modes: readonly Mode[];
  clientMessageId?: string;
};

export async function sendMessage(
  input: SendInput,
  cb: SendCallbacks = {},
  deps: SendDeps = defaultSendDeps,
): Promise<void> {
  const key = input.sessionId ?? NEW_KEY;
  useChat.getState().startTurn(key, {
    sessionId: input.sessionId,
    clientMessageId: input.clientMessageId ?? deps.newId(),
    content: input.content,
    modes: [...input.modes],
  });
  await runTurn(key, cb, deps);
}

// Retry reuses the same client_message_id, so the server cannot create a duplicate message (CHAT-4, CHAT-5).
export async function retryTurn(
  key: string,
  cb: SendCallbacks = {},
  deps: SendDeps = defaultSendDeps,
): Promise<void> {
  const turn = useChat.getState().turns[key];
  if (!turn || turn.status !== "failed") return;
  useChat.getState().dispatchTurn(key, { type: "retry" });
  await runTurn(key, cb, deps);
}

// Stop: keep the partial text and mark it "Stopped" (CHAT-3). The abort listener flushes buffered tokens first.
export function stopTurn(key: string): void {
  abortTurn(key);
  useChat.getState().dispatchTurn(key, { type: "stop" });
}

function fail(key: string, err: unknown): void {
  if (isAbortError(err)) return; // Stop already moved the turn to "stopped"
  useChat.getState().dispatchTurn(key, { type: "error", error: toErrorInfo(err) });
}

async function ensureSession(
  turn: Turn,
  controller: AbortController,
  deps: SendDeps,
  cb: SendCallbacks,
): Promise<string | null> {
  if (turn.sessionId !== null) return turn.sessionId;
  try {
    const session = await deps.createSession(controller.signal);
    moveController(turn.key, session.id);
    const chat = useChat.getState();
    chat.rekeyTurn(turn.key, session.id);
    chat.adoptSession(session.id);
    cb.onSessionCreated?.(session.id);
    return session.id;
  } catch (err) {
    fail(turn.key, err);
    return null;
  }
}

function handleEvent(
  key: string,
  event: SseEvent,
  batcher: ReturnType<typeof createFrameBatcher>,
): void {
  const dispatch = useChat.getState().dispatchTurn;
  switch (event.event) {
    case "status": {
      const stage = asString(event.data.stage);
      if (stage) dispatch(key, { type: "stage", stage });
      return;
    }
    case "token": {
      const text = asString(event.data.text);
      if (text) batcher.push(text);
      return;
    }
    case "done":
      batcher.flush();
      dispatch(key, { type: "done", payload: parseDone(event.data) });
      return;
    case "error":
      batcher.flush();
      dispatch(key, {
        type: "error",
        error: infoFromCode(
          asString(event.data.code) ?? "internal_error",
          asString(event.data.message),
        ),
      });
      return;
    default: {
      const unreachable: never = event.event;
      return unreachable;
    }
  }
}

async function runTurn(startKey: string, cb: SendCallbacks, deps: SendDeps): Promise<void> {
  const first = useChat.getState().turns[startKey];
  if (!first) return;
  const controller = new AbortController();
  registerController(startKey, controller);

  const sessionId = await ensureSession(first, controller, deps, cb);
  if (sessionId === null) {
    settle(startKey, cb);
    dropController(startKey);
    return;
  }
  const key = sessionId;
  const turn = useChat.getState().turns[key];
  if (!turn) return;

  const batcher = createFrameBatcher(
    (text) => useChat.getState().dispatchTurn(key, { type: "tokens", text }),
    deps.schedule,
  );
  controller.signal.addEventListener("abort", () => batcher.flush(), { once: true });

  const body: SendMessageRequest = {
    client_message_id: turn.clientMessageId,
    content: turn.content,
    modes: [...turn.modes],
  };
  try {
    await deps.stream(
      `/v1/chat/sessions/${sessionId}/messages`,
      { body, signal: controller.signal },
      (e) => handleEvent(key, e, batcher),
    );
  } catch (err) {
    batcher.flush();
    fail(key, err);
  }
  batcher.flush();

  const after = useChat.getState().turns[key];
  if (after && (after.status === "sending" || after.status === "streaming")) {
    useChat.getState().dispatchTurn(key, { type: "closed" });
    await recoverClosed(key, turn.clientMessageId, controller, deps);
  }
  settle(key, cb);
  dropController(key);
}

async function recoverClosed(
  key: string,
  clientMessageId: string,
  controller: AbortController,
  deps: SendDeps,
): Promise<void> {
  const dispatch = useChat.getState().dispatchTurn;
  try {
    const result = await waitForGeneration({
      recover: () => deps.recover(key, clientMessageId),
      sleep: deps.sleep,
      visible: deps.visible,
      signal: controller.signal,
    });
    if (result.kind === "running")
      dispatch(key, { type: "error", error: infoFromCode("stream_closed") });
    else dispatch(key, { type: "recovered", result });
  } catch (err) {
    fail(key, err);
  }
}

function settle(key: string, cb: SendCallbacks): void {
  const chat = useChat.getState();
  const turn = chat.turns[key];
  if (!turn) return;
  if (turn.status === "done" && turn.sessionId && chat.activeSessionId !== turn.sessionId)
    chat.markUnread(turn.sessionId);
  if (turn.status === "failed") chat.restoreDraft(turn.content); // the prompt stays in the input (CHAT-5)
  cb.onSettled?.({ sessionId: turn.sessionId, status: turn.status });
}
