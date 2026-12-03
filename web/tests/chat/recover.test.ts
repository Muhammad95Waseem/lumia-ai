import { describe, expect, it } from "vitest";
import { recoverGeneration, waitForGeneration, type RecoverResult } from "@/lib/chat/recover";
import { callsOf, fakeClient } from "./helpers";

describe("reading what the server stored after a closed stream (CHAT-22)", () => {
  const answer = (message: unknown, generation: unknown) =>
    fakeClient((rec) => ({
      data: rec.table === "chat_messages" ? message : generation,
      error: null,
    }));

  it("finds the user's message by client_message_id, then its generation", async () => {
    const { client, queries } = answer({ id: "u1" }, { status: "done", error_code: null });
    expect(await recoverGeneration(client, "s1", "cid")).toEqual({ kind: "done" });
    expect(callsOf(queries[0]!, "eq")).toEqual([
      ["session_id", "s1"],
      ["client_message_id", "cid"],
      ["role", "user"],
    ]);
    expect(callsOf(queries[1]!, "eq")).toEqual([["user_message_id", "u1"]]);
  });

  it("maps every stored status", async () => {
    expect(
      await recoverGeneration(answer({ id: "u1" }, { status: "stopped" }).client, "s", "c"),
    ).toEqual({ kind: "stopped" });
    expect(
      await recoverGeneration(
        answer({ id: "u1" }, { status: "failed", error_code: "ai_busy" }).client,
        "s",
        "c",
      ),
    ).toEqual({ kind: "failed", code: "ai_busy" });
    expect(
      await recoverGeneration(answer({ id: "u1" }, { status: "running" }).client, "s", "c"),
    ).toEqual({ kind: "running" });
    expect(await recoverGeneration(answer({ id: "u1" }, null).client, "s", "c")).toEqual({
      kind: "running",
    });
  });

  it("says 'missing' when the message was never stored, so a Retry is safe", async () => {
    expect(await recoverGeneration(answer(null, null).client, "s", "c")).toEqual({
      kind: "missing",
    });
  });

  it("raises a read error", async () => {
    const { client } = fakeClient(() => ({ data: null, error: { message: "x" } }));
    await expect(recoverGeneration(client, "s", "c")).rejects.toThrow("recover_failed");
  });
});

describe("waiting for a generation", () => {
  const noWait = async () => undefined;

  it("polls until the generation finishes", async () => {
    const results: RecoverResult[] = [{ kind: "running" }, { kind: "running" }, { kind: "done" }];
    let calls = 0;
    const out = await waitForGeneration({
      recover: async () => results[calls++] ?? { kind: "done" },
      sleep: noWait,
      visible: noWait,
    });
    expect(out).toEqual({ kind: "done" });
    expect(calls).toBe(3);
  });

  it("gives up after the maximum number of polls and reports it is still running", async () => {
    let calls = 0;
    const out = await waitForGeneration({
      recover: async () => (calls++, { kind: "running" }),
      sleep: noWait,
      visible: noWait,
      maxPolls: 4,
    });
    expect(out).toEqual({ kind: "running" });
    expect(calls).toBe(4);
  });

  it("waits 3 seconds between polls and for the tab to be visible", async () => {
    const waits: number[] = [];
    let visibleCalls = 0;
    let n = 0;
    await waitForGeneration({
      recover: async () => (n++ < 2 ? { kind: "running" } : { kind: "done" }),
      sleep: async (ms) => void waits.push(ms),
      visible: async () => void visibleCalls++,
    });
    expect(waits).toEqual([3000, 3000]);
    expect(visibleCalls).toBe(3);
  });

  it("stops at once when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const out = await waitForGeneration({
      recover: async () => (calls++, { kind: "done" }),
      signal: controller.signal,
      sleep: noWait,
      visible: noWait,
    });
    expect(calls).toBe(0);
    expect(out).toEqual({ kind: "running" });
  });
});
