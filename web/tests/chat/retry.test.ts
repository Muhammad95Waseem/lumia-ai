import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import type { GenerateCall } from "@/lib/chat/generate";
import { generateModes, autoNavigateHref, missingModes } from "@/lib/chat/generate";
import { regenerate } from "@/lib/chat/regenerate";
import { retryTurn, sendMessage } from "@/lib/chat/send";
import { useChat } from "@/lib/stores/chat";
import { card, makeDeps } from "./helpers";

describe("retry of a failed message (CHAT-4, CHAT-5)", () => {
  beforeEach(() => useChat.getState().reset());

  it("sends the same client_message_id again, so the server cannot create a duplicate", async () => {
    const ids: string[] = [];
    let attempt = 0;
    const { deps } = makeDeps(async (emit, _signal, body) => {
      ids.push((body as { client_message_id: string }).client_message_id);
      attempt += 1;
      if (attempt === 1) throw new ApiError(503, "ai_unavailable", "down");
      emit({ event: "token", data: { text: "ok" } });
      emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } });
    });
    await sendMessage({ sessionId: "s1", content: "hello", modes: [] }, {}, deps);
    expect(useChat.getState().turns["s1"]?.status).toBe("failed");
    await retryTurn("s1", {}, deps);
    expect(ids).toEqual(["cid-1", "cid-1"]);
    expect(useChat.getState().turns["s1"]?.status).toBe("done");
    expect(useChat.getState().turns["s1"]?.text).toBe("ok");
  });

  it("does not retry a turn that is not failed", async () => {
    let calls = 0;
    const { deps } = makeDeps(async (emit) => {
      calls += 1;
      emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } });
    });
    await sendMessage({ sessionId: "s2", content: "x", modes: [] }, {}, deps);
    await retryTurn("s2", {}, deps);
    expect(calls).toBe(1);
  });

  it("retries a failed session creation without losing the message", async () => {
    let created = 0;
    const { deps } = makeDeps(
      async (emit) => emit({ event: "done", data: { message_id: "m", resources: [], usage: {} } }),
      {
        createSession: async () => {
          created += 1;
          if (created === 1) throw new ApiError(500, "internal_error", "x");
          return { id: "s3", title: "t", created_at: "t", updated_at: "t" };
        },
      },
    );
    await sendMessage({ sessionId: null, content: "first", modes: [] }, {}, deps);
    expect(useChat.getState().turns["new"]?.status).toBe("failed");
    await retryTurn("new", {}, deps);
    expect(useChat.getState().turns["s3"]?.status).toBe("done");
  });
});

describe("per-mode retry and the offer button (CHAT-16, SD3)", () => {
  beforeEach(() => useChat.getState().reset());

  const ok =
    (kind: "task" | "quiz"): GenerateCall =>
    async <T>() =>
      ({ cards: [card(kind)], errors: [] }) as T;

  it("asks the server for one mode with the prompt as topic and no options", async () => {
    const seen: { path: string; body: unknown }[] = [];
    const call: GenerateCall = async <T>(path: string, init: { method: string; body: unknown }) => {
      seen.push({ path, body: init.body });
      return { cards: [card("task")], errors: [] } as T;
    };
    const out = await generateModes(
      { sessionId: "s1", clientMessageId: "r1", modes: ["code"], topic: "bubble sort" },
      call,
    );
    expect(seen[0]?.path).toBe("/v1/chat/sessions/s1/generate");
    expect(seen[0]?.body).toEqual({
      client_message_id: "r1",
      modes: ["code"],
      topic: "bubble sort",
    });
    expect(out.cards.map((c) => c.kind)).toEqual(["task"]);
  });

  it("reads the failed modes of a partial failure", async () => {
    const call: GenerateCall = async <T>() =>
      ({
        cards: [card("quiz")],
        errors: [{ mode: "code", code: "ai_busy", message: "busy" }],
      }) as T;
    const out = await generateModes(
      { sessionId: "s", clientMessageId: "r", modes: ["code", "quiz"], topic: "t" },
      call,
    );
    expect(out.errors[0]?.mode).toBe("code");
    expect(missingModes(["code", "quiz"], out.cards)).toEqual(["code"]);
  });

  it("a successful retry marks the mode resolved and drops its retry id", async () => {
    await regenerate({ sessionId: "s1", modes: ["code"], topic: "t" }, {}, ok("task"));
    const gen = useChat.getState().gen["s1"];
    expect(gen?.resolved).toEqual(["code"]);
    expect(gen?.busy).toEqual([]);
    expect(gen?.cards.length).toBe(1);
    expect(useChat.getState().retryIds["s1:code"]).toBeUndefined();
  });

  it("double click starts one request", async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: GenerateCall = async <T>() => {
      calls += 1;
      await gate;
      return { cards: [card("quiz")], errors: [] } as T;
    };
    const first = regenerate({ sessionId: "s2", modes: ["quiz"], topic: "t" }, {}, slow);
    const second = regenerate({ sessionId: "s2", modes: ["quiz"], topic: "t" }, {}, slow);
    release();
    await Promise.all([first, second]);
    expect(calls).toBe(1);
  });

  it("keeps the same id after a lost connection, and a fresh one after a server answer", async () => {
    const ids: string[] = [];
    const flaky: GenerateCall = async <T>(_p: string, init: { method: string; body: unknown }) => {
      ids.push((init.body as { client_message_id: string }).client_message_id);
      if (ids.length === 1) throw new TypeError("Failed to fetch");
      if (ids.length === 2) throw new ApiError(503, "ai_unavailable", "down");
      return { cards: [card("quiz")], errors: [] } as T;
    };
    const args = { sessionId: "s3", modes: ["quiz" as const], topic: "t" };
    await regenerate(args, {}, flaky);
    await regenerate(args, {}, flaky);
    await regenerate(args, {}, flaky);
    expect(ids[0]).toBe(ids[1]); // network error: same request again
    expect(ids[2]).not.toBe(ids[1]); // after a server answer: a new request
    expect(useChat.getState().gen["s3"]?.resolved).toEqual(["quiz"]);
  });

  it("a failed retry shows its own message for that mode only", async () => {
    const failing: GenerateCall = async () => {
      throw new ApiError(503, "ai_unavailable", "down");
    };
    await regenerate({ sessionId: "s4", modes: ["code"], topic: "t" }, {}, failing);
    const gen = useChat.getState().gen["s4"];
    expect(gen?.errors.code?.code).toBe("ai_unavailable");
    expect(gen?.errors.quiz).toBeUndefined();
    expect(gen?.busy).toEqual([]);
  });

  it("opens the task first when both were generated; a course never pulls the user away", () => {
    expect(autoNavigateHref([card("quiz"), card("task")])).toBe("/sandbox");
    expect(autoNavigateHref([card("quiz")])).toBe("/quiz");
    expect(autoNavigateHref([card("course")])).toBeNull();
    expect(autoNavigateHref([card("task", "t1", { state: "expired" })])).toBeNull();
  });
});
