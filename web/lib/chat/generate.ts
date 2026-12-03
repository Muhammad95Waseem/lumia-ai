import { api } from "@/lib/api";
import { parseModeError, type ModeError } from "./events";
import type { GenerateRequest, GenerateResponse, Mode, ResourceCard, ResourceKind } from "./types";

export function kindForMode(mode: Mode): ResourceKind {
  return mode === "code" ? "task" : mode;
}

export function modeForKind(kind: ResourceKind): Mode {
  return kind === "task" ? "code" : kind;
}

// Modes that were asked for and produced no card.
export function missingModes(requested: readonly Mode[], cards: readonly ResourceCard[]): Mode[] {
  const present = new Set(cards.map((c) => c.kind));
  return requested.filter((m) => !present.has(kindForMode(m)));
}

export type GenerateOutcome = { cards: ResourceCard[]; errors: ModeError[] };

// The network call is a parameter so the retry rules can be tested without a server.
export type GenerateCall = <T>(path: string, init: { method: string; body: unknown }) => Promise<T>;
const defaultCall: GenerateCall = (path, init) => api(path, init);

// Used for the per-mode Retry and for the offer button (SD3). The prompt text is the topic; no options are sent
// because the interface has no controls for count, difficulty or language.
export async function generateModes(
  args: {
    sessionId: string;
    clientMessageId: string;
    modes: readonly Mode[];
    topic: string;
  },
  call: GenerateCall = defaultCall,
): Promise<GenerateOutcome> {
  const body: GenerateRequest = {
    client_message_id: args.clientMessageId,
    modes: [...args.modes],
    topic: args.topic,
  };
  const response = await call<GenerateResponse>(`/v1/chat/sessions/${args.sessionId}/generate`, {
    method: "POST",
    body,
  });
  const errors: ModeError[] = [];
  for (const entry of response.errors ?? []) {
    const parsed = parseModeError(entry);
    if (parsed) errors.push(parsed);
  }
  return { cards: response.cards, errors };
}

// CHAT-12: a task opens first when both were generated; a course never pulls the user away from the chat.
export function autoNavigateHref(cards: readonly ResourceCard[]): string | null {
  const task = cards.find((c) => c.kind === "task" && c.state === "available");
  if (task) return task.href;
  const quiz = cards.find((c) => c.kind === "quiz" && c.state === "available");
  return quiz ? quiz.href : null;
}
