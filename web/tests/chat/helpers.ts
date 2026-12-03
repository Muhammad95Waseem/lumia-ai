import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import type { DonePayload } from "@/lib/chat/events";
import type { MessageRow, ResourceCard, ResourceRow } from "@/lib/chat/types";
import type { SendDeps } from "@/lib/chat/send";
import type { SseEvent } from "@/lib/sse";

export type Call = { method: string; args: unknown[] };
export type Recorded = { table: string; calls: Call[] };
type Reply = { data: unknown; error: { message: string } | null };

// A chainable stand-in for the Supabase query builder: it records every call and answers from `respond`.
export function fakeClient(respond: (rec: Recorded) => Reply): {
  client: SupabaseClient<Database>;
  queries: Recorded[];
} {
  const queries: Recorded[] = [];
  const client = {
    from(table: string) {
      const rec: Recorded = { table, calls: [] };
      queries.push(rec);
      const builder: Record<string, unknown> = {};
      for (const method of [
        "select",
        "eq",
        "lt",
        "in",
        "or",
        "ilike",
        "order",
        "limit",
        "maybeSingle",
      ]) {
        builder[method] = (...args: unknown[]) => {
          rec.calls.push({ method, args });
          return builder;
        };
      }
      builder.then = (ok: (r: Reply) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(respond(rec)).then(ok, bad);
      return builder;
    },
  };
  // One cast for the whole test double: the real type has hundreds of members the code under test never touches.
  return { client: client as unknown as SupabaseClient<Database>, queries };
}

export function callsOf(rec: Recorded, method: string): unknown[][] {
  return rec.calls.filter((c) => c.method === method).map((c) => c.args);
}

export function card(
  kind: ResourceCard["kind"],
  id = `${kind}-1`,
  extra: Partial<ResourceCard> = {},
): ResourceCard {
  const href = kind === "task" ? "/sandbox" : kind === "quiz" ? "/quiz" : "/courses/c1";
  return {
    id,
    kind,
    ref_id: kind === "course" ? "c1" : null,
    title: `${kind} title`,
    summary: {},
    state: "available",
    href,
    ...extra,
  };
}

export function message(
  seq: number,
  role: "user" | "assistant",
  clientMessageId: string,
  extra: Partial<MessageRow> = {},
): MessageRow {
  return {
    id: `${role[0]}${seq}`,
    seq,
    role,
    content: `${role} ${seq}`,
    modes: [],
    status: "complete",
    clientMessageId,
    createdAt: "2026-11-01T10:00:00Z",
    ...extra,
  };
}

export function resource(
  kind: ResourceRow["kind"],
  id: string,
  messageId: string | null,
): ResourceRow {
  return {
    id,
    kind,
    refId: kind === "course" ? "c1" : null,
    summary: messageId ? { message_id: messageId } : {},
    state: "available",
    createdAt: "2026-11-01T10:00:01Z",
  };
}

export function donePayload(extra: Partial<DonePayload> = {}): DonePayload {
  return {
    messageId: "m1",
    cards: [],
    errors: [],
    clarify: null,
    offer: null,
    remaining: {},
    ...extra,
  };
}

export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// Dependencies for the stream runner: instant scheduling, no waiting, a scripted stream.
export function makeDeps(
  script: (
    emit: (e: SseEvent) => void,
    signal: AbortSignal | undefined,
    body: unknown,
  ) => Promise<void>,
  overrides: Partial<SendDeps> = {},
): { deps: SendDeps; paths: string[]; bodies: unknown[] } {
  const paths: string[] = [];
  const bodies: unknown[] = [];
  const deps: SendDeps = {
    createSession: async () => ({ id: "s1", title: "New chat", created_at: "t", updated_at: "t" }),
    stream: async (path, init, on) => {
      paths.push(path);
      bodies.push(init.body);
      await script(on, init.signal, init.body);
    },
    recover: async () => ({ kind: "done" }),
    newId: () => "cid-1",
    schedule: (fn) => fn(),
    sleep: async () => undefined,
    visible: async () => undefined,
    ...overrides,
  };
  return { deps, paths, bodies };
}

export function waitForAbort(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener(
      "abort",
      () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
      { once: true },
    );
  });
}
