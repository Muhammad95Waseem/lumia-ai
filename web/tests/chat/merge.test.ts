import { describe, expect, it } from "vitest";
import { buildThread, mergeRows, modesUsed, pendingView } from "@/lib/chat/merge";
import { newTurn } from "@/lib/chat/turn";
import { message, resource } from "./helpers";

describe("thread order (CHAT-21)", () => {
  it("orders by the server seq, never by time", () => {
    const rows = [
      message(3, "user", "c2", { createdAt: "2026-11-01T09:00:00Z" }),
      message(1, "user", "c1", { createdAt: "2026-11-01T12:00:00Z" }),
      message(2, "assistant", "c1", { createdAt: "2026-11-01T11:00:00Z" }),
    ];
    expect(buildThread(rows, []).map((m) => m.row.seq)).toEqual([1, 2, 3]);
    expect(mergeRows([rows[0]!], [rows[1]!, rows[2]!]).map((r) => r.seq)).toEqual([1, 2, 3]);
  });

  it("merges earlier pages with the newest page without duplicates", () => {
    const a = [message(1, "user", "c1"), message(2, "assistant", "c1")];
    const b = [message(2, "assistant", "c1"), message(3, "user", "c2")];
    expect(mergeRows(a, b).map((r) => r.id)).toEqual(["u1", "a2", "u3"]);
  });
});

describe("cards in the thread", () => {
  const rows = [
    message(1, "user", "c1", { modes: ["code", "quiz"] }),
    message(2, "assistant", "c1"),
  ];

  it("puts a card under the message named in its summary", () => {
    const thread = buildThread(rows, [resource("quiz", "r1", "a2")]);
    expect(thread[1]?.cards.map((c) => c.id)).toEqual(["r1"]);
    expect(thread[0]?.cards).toEqual([]);
  });

  it("falls back to the last assistant message when a card has no message_id", () => {
    const thread = buildThread(rows, [resource("quiz", "r1", null)]);
    expect(thread[1]?.cards).toHaveLength(1);
  });

  it("offers Retry again for a mode that has no card when another mode succeeded", () => {
    const thread = buildThread(rows, [resource("quiz", "r1", "a2")]);
    expect(thread[1]?.retryModes).toEqual(["code"]);
  });

  it("offers no Retry when nothing was generated (a clarifying question) or everything was", () => {
    expect(buildThread(rows, [])[1]?.retryModes).toEqual([]);
    expect(
      buildThread(rows, [resource("task", "r1", "a2"), resource("quiz", "r2", "a2")])[1]
        ?.retryModes,
    ).toEqual([]);
  });

  it("offers no Retry for a reply that was stopped", () => {
    const stopped = [rows[0]!, message(2, "assistant", "c1", { status: "stopped" })];
    expect(buildThread(stopped, [resource("quiz", "r1", "a2")])[1]?.retryModes).toEqual([]);
  });

  it("lists the modes used in a conversation for the header chip", () => {
    expect(modesUsed(rows).sort()).toEqual(["code", "quiz"]);
  });
});

describe("local turn versus stored rows", () => {
  const turn = newTurn({
    key: "s",
    sessionId: "s",
    clientMessageId: "c1",
    content: "q",
    modes: [],
  });
  const live = { ...turn, status: "streaming" as const };
  const done = { ...turn, status: "done" as const };

  it("shows the optimistic message until the stored one arrives", () => {
    expect(pendingView([], live)).toEqual({ showUser: true, showReply: true, settled: false });
    expect(pendingView([message(1, "user", "c1")], live)).toEqual({
      showUser: false,
      showReply: true,
      settled: false,
    });
  });

  it("is settled once both stored rows exist and the turn is over", () => {
    const stored = [message(1, "user", "c1"), message(2, "assistant", "c1")];
    expect(pendingView(stored, done)).toEqual({ showUser: false, showReply: false, settled: true });
    expect(pendingView(stored, live).settled).toBe(false);
  });

  it("matches by client_message_id, so another message does not settle the turn", () => {
    expect(
      pendingView([message(1, "user", "other"), message(2, "assistant", "other")], done).showUser,
    ).toBe(true);
  });

  it("shows nothing without a turn", () => {
    expect(pendingView([], undefined)).toEqual({
      showUser: false,
      showReply: false,
      settled: false,
    });
  });
});
