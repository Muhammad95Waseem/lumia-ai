import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { asString, isRecord } from "./guards";
import { sleep, waitUntilVisible } from "./timing";

export type RecoverResult =
  | { kind: "done" }
  | { kind: "running" }
  | { kind: "stopped" }
  | { kind: "failed"; code: string | null }
  | { kind: "missing" };

// CHAT-22: a stream that closed without `done` or `error` is not a success. Read what the server stored instead.
export async function recoverGeneration(
  client: SupabaseClient<Database>,
  sessionId: string,
  clientMessageId: string,
): Promise<RecoverResult> {
  const msg = await client
    .from("chat_messages")
    .select("id")
    .eq("session_id", sessionId)
    .eq("client_message_id", clientMessageId)
    .eq("role", "user")
    .maybeSingle();
  if (msg.error) throw new Error("recover_failed", { cause: msg.error });
  const userMessage: unknown = msg.data;
  const userMessageId = isRecord(userMessage) ? asString(userMessage.id) : null;
  if (!userMessageId) return { kind: "missing" };

  const gen = await client
    .from("chat_generations")
    .select("status,error_code")
    .eq("user_message_id", userMessageId)
    .maybeSingle();
  if (gen.error) throw new Error("recover_failed", { cause: gen.error });
  const row: unknown = gen.data;
  if (!isRecord(row)) return { kind: "running" }; // the row is written right after the message
  switch (row.status) {
    case "done":
      return { kind: "done" };
    case "stopped":
      return { kind: "stopped" };
    case "failed":
      return { kind: "failed", code: asString(row.error_code) };
    default:
      return { kind: "running" };
  }
}

export type WaitOptions = {
  recover: () => Promise<RecoverResult>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  visible?: (signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  intervalMs?: number;
  maxPolls?: number;
};

// Polls every 3 s while the tab is visible; returns the last answer (still "running" if it never finished).
export async function waitForGeneration(opts: WaitOptions): Promise<RecoverResult> {
  const wait = opts.sleep ?? sleep;
  const visible = opts.visible ?? waitUntilVisible;
  const interval = opts.intervalMs ?? 3000;
  const maxPolls = opts.maxPolls ?? 40;
  let last: RecoverResult = { kind: "running" };
  for (let i = 0; i < maxPolls; i += 1) {
    if (opts.signal?.aborted) return last;
    await visible(opts.signal);
    last = await opts.recover();
    if (last.kind !== "running") return last;
    await wait(interval, opts.signal);
  }
  return last;
}
