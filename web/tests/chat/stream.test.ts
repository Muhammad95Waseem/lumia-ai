import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { infoFromCode } from "@/lib/chat/errors";
import { sendMessage, stopTurn } from "@/lib/chat/send";
import { newTurn, turnReducer, type Turn } from "@/lib/chat/turn";
import { useChat } from "@/lib/stores/chat";
import { donePayload, makeDeps, tick, waitForAbort } from "./helpers";

const fresh = (): Turn =>
  newTurn({ key: "k", sessionId: "s", clientMessageId: "c", content: "hi", modes: [] });

describe("turn state machine (CHAT-2, CHAT-3, CHAT-22)", () => {
  it("collects tokens and moves from sending to streaming", () => {
    let t = fresh();
    expect(t.status).toBe("sending");
    t = turnReducer(t, { type: "tokens", text: "Hel" });
    t = turnReducer(t, { type: "tokens", text: "lo" });
    expect(t.status).toBe("streaming");
    expect(t.text).toBe("Hello");
  });

  it("Stop keeps the partial text and ignores late tokens", () => {
    let t = turnReducer(fresh(), { type: "tokens", text: "partial" });
    t = turnReducer(t, { type: "stop" });
    t = turnReducer(t, { type: "tokens", text: " late" });
    expect(t.status).toBe("stopped");
    expect(t.text).toBe("partial");
  });

  it("a finished turn does not accept more events", () => {
    const done = turnReducer(fresh(), { type: "done", payload: donePayload() });
    expect(done.status).toBe("done");
    expect(turnReducer(done, { type: "error", error: infoFromCode("ai_busy") })).toBe(done);
    expect(turnReducer(done, { type: "stop" })).toBe(done);
  });

  it("an error keeps the partial text and the code", () => {
    let t = turnReducer(fresh(), { type: "tokens", text: "part" });
    t = turnReducer(t, { type: "error", error: infoFromCode("ai_unavailable") });
    expect(t.status).toBe("failed");
    expect(t.text).toBe("part");
    expect(t.error?.code).toBe("ai_unavailable");
  });

  it("retry is possible only from failed, and clears the old text", () => {
    const failed = turnReducer(turnReducer(fresh(), { type: "tokens", text: "x" }), {
      type: "error",
      error: infoFromCode("network"),
    });
    const again = turnReducer(failed, { type: "retry" });
    expect(again.status).toBe("sending");
    expect(again.text).toBe("");
    expect(again.error).toBeNull();
    expect(again.clientMessageId).toBe("c");
    const stopped = turnReducer(fresh(), { type: "stop" });
    expect(turnReducer(stopped, { type: "retry" })).toBe(stopped);
  });

  it("a closed stream is recovering, never done", () => {
    const closed = turnReducer(turnReducer(fresh(), { type: "tokens", text: "p" }), {
      type: "closed",
    });
    expect(closed.status).toBe("recovering");
    expect(turnReducer(closed, { type: "recovered", result: { kind: "done" } }).status).toBe(
      "done",
    );
    expect(turnReducer(closed, { type: "recovered", result: { kind: "stopped" } }).status).toBe(
      "stopped",
    );
    expect(turnReducer(closed, { type: "recovered", result: { kind: "running" } })).toBe(closed);
    const failed = turnReducer(closed, {
      type: "recovered",
      result: { kind: "failed", code: "ai_busy" },
    });
    expect(failed.error?.code).toBe("ai_busy");
    const missing = turnReducer(closed, { type: "recovered", result: { kind: "missing" } });
    expect(missing.status).toBe("failed");
    expect(missing.error?.code).toBe("stream_closed");
  });

  it("ignores 'recovered' unless the turn is recovering", () => {
    const t = fresh();
    expect(turnReducer(t, { type: "recovered", result: { kind: "done" } })).toBe(t);
  });
});

describe("sending a message", () => {
  beforeEach(() => useChat.getState().reset());

  it("creates the conversation on the first message and streams into it", async () => {
    const { deps, paths, bodies } = makeDeps(async (emit) => {
      emit({ event: "status", data: { stage: "thinking" } });
      emit({ event: "token", data: { text: "Hi " } });
      emit({ event: "token", data: { text: "there" } });
      emit({ event: "done", data: { message_id: "m1", resources: [], usage: {} } });
    });
    let created = "";
    let settled = "";
    await sendMessage(
      { sessionId: null, content: "hello", modes: ["quiz"] },
      { onSessionCreated: (id) => (created = id), onSettled: (i) => (settled = i.status) },
      deps,
    );
    const chat = useChat.getState();
    expect(created).toBe("s1");
    expect(settled).toBe("done");
    expect(paths).toEqual(["/v1/chat/sessions/s1/messages"]);
    expect(bodies).toEqual([{ client_message_id: "cid-1", content: "hello", modes: ["quiz"] }]);
    expect(chat.turns["s1"]?.text).toBe("Hi there");
    expect(chat.turns["new"]).toBeUndefined();
    expect(chat.activeSessionId).toBe("s1");
    expect(chat.draft).toBe("");
  });

  it("shows the user's message at once (optimistic) and clears the input", async () => {
    useChat.getState().setDraft("typed");
    let during: Turn | undefined;
    const { deps } = makeDeps(async (emit) => {
      during = useChat.getState().turns["s1"];
      emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } });
    });
    await sendMessage({ sessionId: "s1", content: "typed", modes: [] }, {}, deps);
    expect(during?.content).toBe("typed");
    expect(during?.status).toBe("sending");
    expect(useChat.getState().draft).toBe("");
  });

  it("Stop keeps the partial reply and marks it stopped", async () => {
    const { deps } = makeDeps(async (emit, signal) => {
      emit({ event: "token", data: { text: "partial" } });
      await waitForAbort(signal);
    });
    const running = sendMessage({ sessionId: "s2", content: "x", modes: [] }, {}, deps);
    await tick();
    stopTurn("s2");
    await running;
    const turn = useChat.getState().turns["s2"];
    expect(turn?.status).toBe("stopped");
    expect(turn?.text).toBe("partial");
  });

  it("a failure keeps the prompt for the input and shows the code (Gemini failure)", async () => {
    const { deps } = makeDeps(async () => {
      throw new ApiError(503, "ai_unavailable", "down");
    });
    await sendMessage({ sessionId: "s3", content: "my prompt", modes: [] }, {}, deps);
    const chat = useChat.getState();
    expect(chat.turns["s3"]?.status).toBe("failed");
    expect(chat.turns["s3"]?.error?.code).toBe("ai_unavailable");
    expect(chat.draft).toBe("my prompt");
  });

  it("an in-stream error event becomes a failed turn", async () => {
    const { deps } = makeDeps(async (emit) => {
      emit({ event: "token", data: { text: "a" } });
      emit({ event: "error", data: { code: "ai_busy", message: "busy" } });
    });
    await sendMessage({ sessionId: "s4", content: "x", modes: [] }, {}, deps);
    expect(useChat.getState().turns["s4"]?.error?.code).toBe("ai_busy");
    expect(useChat.getState().turns["s4"]?.text).toBe("a");
  });

  it("a stream that closes without done reads the stored answer instead of claiming success", async () => {
    const asked: string[] = [];
    const { deps } = makeDeps(
      async (emit) => {
        emit({ event: "token", data: { text: "part" } });
      },
      {
        recover: async (sessionId, clientMessageId) => {
          asked.push(`${sessionId}:${clientMessageId}`);
          return { kind: "failed", code: "ai_unavailable" };
        },
      },
    );
    await sendMessage({ sessionId: "s5", content: "x", modes: [] }, {}, deps);
    expect(asked).toEqual(["s5:cid-1"]);
    expect(useChat.getState().turns["s5"]?.status).toBe("failed");
  });

  it("a closed stream whose answer was saved ends as done", async () => {
    const { deps } = makeDeps(async () => undefined, { recover: async () => ({ kind: "done" }) });
    await sendMessage({ sessionId: "s6", content: "x", modes: [] }, {}, deps);
    expect(useChat.getState().turns["s6"]?.status).toBe("done");
  });

  it("marks a conversation unread when it finishes while another one is open (CHAT-7)", async () => {
    useChat.getState().setActiveSession("other");
    const { deps } = makeDeps(async (emit) =>
      emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } }),
    );
    await sendMessage({ sessionId: "s7", content: "x", modes: [] }, {}, deps);
    expect(useChat.getState().unread["s7"]).toBe(true);
    useChat.getState().setActiveSession("s7");
    expect(useChat.getState().unread["s7"]).toBeUndefined();
  });

  it("leaving a conversation does not abort its generation", async () => {
    let aborted = false;
    const { deps } = makeDeps(async (emit, signal) => {
      signal?.addEventListener("abort", () => (aborted = true));
      useChat.getState().setActiveSession("elsewhere");
      await tick();
      emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } });
    });
    await sendMessage({ sessionId: "s8", content: "x", modes: [] }, {}, deps);
    expect(aborted).toBe(false);
    expect(useChat.getState().turns["s8"]?.status).toBe("done");
  });

  it("returns the cards of a generation in the done event", async () => {
    const { deps } = makeDeps(async (emit) =>
      emit({
        event: "done",
        data: {
          message_id: "m",
          resources: [
            {
              id: "r1",
              kind: "quiz",
              ref_id: null,
              title: "Q",
              summary: { message_id: "m" },
              state: "available",
              href: "/quiz",
            },
          ],
          usage: { errors: [{ mode: "code", code: "ai_busy", message: "busy" }] },
        },
      }),
    );
    await sendMessage({ sessionId: "s9", content: "x", modes: ["code", "quiz"] }, {}, deps);
    const done = useChat.getState().turns["s9"]?.done;
    expect(done?.cards.map((c) => c.kind)).toEqual(["quiz"]);
    expect(done?.errors[0]?.mode).toBe("code");
  });
});
