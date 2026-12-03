import { ApiError } from "@/lib/api";
import { useChat } from "@/lib/stores/chat";
import { toErrorInfo } from "./errors";
import { generateModes, type GenerateCall } from "./generate";
import type { Mode, ResourceCard } from "./types";

// Retry of a failed mode and the "Generate this quiz?" offer both go through POST …/generate (SD3).
// One client_message_id is kept per (conversation, mode) while a request is open, so a double click or a retry
// after a lost connection creates one resource. After a definitive server answer the id is dropped, so the next
// click is a fresh request and not a replay of the stored failure.
export async function regenerate(
  args: { sessionId: string; modes: readonly Mode[]; topic: string },
  cb: { onCards?: (cards: ResourceCard[]) => void; onSettled?: () => void } = {},
  call?: GenerateCall,
): Promise<void> {
  const chat = useChat.getState();
  const first = args.modes[0];
  if (!first || !chat.genStart(args.sessionId, args.modes)) return;
  const clientMessageId = chat.retryIdFor(args.sessionId, first);
  const forget = () => {
    for (const m of args.modes) useChat.getState().clearRetryId(args.sessionId, m);
  };
  try {
    const outcome = await generateModes(
      { sessionId: args.sessionId, clientMessageId, modes: args.modes, topic: args.topic },
      ...(call ? [call] : []),
    );
    forget();
    useChat.getState().genDone(args.sessionId, args.modes, outcome);
    if (outcome.cards.length > 0) cb.onCards?.(outcome.cards);
  } catch (err) {
    if (err instanceof ApiError) forget();
    useChat.getState().genFailed(args.sessionId, args.modes, toErrorInfo(err));
  }
  cb.onSettled?.();
}
