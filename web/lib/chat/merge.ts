import { missingModes } from "./generate";
import { cardFromRow, messageIdOfCard } from "./rows";
import { isLive, type Turn } from "./turn";
import type { MessageRow, Mode, ResourceCard, ResourceRow } from "./types";

export type ThreadMessage = {
  row: MessageRow;
  cards: ResourceCard[];
  // Modes that were asked for, produced a card for another mode, and have none: shown with Retry (CHAT-16).
  retryModes: Mode[];
};

// The thread is the stored rows in `seq` order, with each card under the assistant message it belongs to.
// A card without a usable message_id goes under the last assistant message.
export function buildThread(
  rows: readonly MessageRow[],
  resources: readonly ResourceRow[],
): ThreadMessage[] {
  const ordered = [...rows].sort((a, b) => a.seq - b.seq);
  const lastAssistant = [...ordered].reverse().find((r) => r.role === "assistant");
  const byMessage = new Map<string, ResourceCard[]>();
  for (const res of resources) {
    const card = cardFromRow(res);
    const target = messageIdOfCard(card) ?? lastAssistant?.id;
    if (!target) continue;
    byMessage.set(target, [...(byMessage.get(target) ?? []), card]);
  }
  return ordered.map((row, index) => {
    const cards = byMessage.get(row.id) ?? [];
    return {
      row,
      cards,
      retryModes: row.role === "assistant" ? inferRetryModes(ordered, index, cards) : [],
    };
  });
}

// The failed modes only exist in the live `done` event, so after a reload they are inferred from the user's message:
// only when at least one card exists, which rules out the "no topic" clarifying question and a total failure.
function inferRetryModes(
  ordered: readonly MessageRow[],
  assistantIndex: number,
  cards: readonly ResourceCard[],
): Mode[] {
  const assistant = ordered[assistantIndex];
  if (!assistant || cards.length === 0 || assistant.status !== "complete") return [];
  const user = ordered.find(
    (r) => r.role === "user" && r.clientMessageId === assistant.clientMessageId,
  );
  if (!user) return [];
  return missingModes(user.modes, cards);
}

export type PendingView = {
  showUser: boolean; // the optimistic user message, until the stored one arrives
  showReply: boolean; // the live or just-finished reply, until the stored one arrives
  settled: boolean; // both stored rows exist and the turn is over: the local turn can be dropped
};

// Stored rows and the local turn are matched by (client_message_id, role), which the database keeps unique.
export function pendingView(
  rows: readonly MessageRow[],
  turn: Pick<Turn, "clientMessageId" | "status"> | undefined,
): PendingView {
  if (!turn) return { showUser: false, showReply: false, settled: false };
  const hasUser = rows.some((r) => r.role === "user" && r.clientMessageId === turn.clientMessageId);
  const hasReply = rows.some(
    (r) => r.role === "assistant" && r.clientMessageId === turn.clientMessageId,
  );
  return {
    showUser: !hasUser,
    showReply: !hasReply,
    settled: !isLive(turn.status) && hasUser && (hasReply || turn.status === "failed"),
  };
}

export function modesUsed(rows: readonly MessageRow[]): Mode[] {
  const used = new Set<Mode>();
  for (const r of rows) if (r.role === "user") for (const m of r.modes) used.add(m);
  return [...used];
}

// Earlier pages loaded in the browser plus the newest page from the server; one row per id, in `seq` order.
export function mergeRows(a: readonly MessageRow[], b: readonly MessageRow[]): MessageRow[] {
  const byId = new Map<string, MessageRow>();
  for (const r of [...a, ...b]) byId.set(r.id, r);
  return [...byId.values()].sort((x, y) => x.seq - y.seq);
}
