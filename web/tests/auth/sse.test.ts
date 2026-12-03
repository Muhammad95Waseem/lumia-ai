// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));

import { ApiError } from "@/lib/api";
import { streamSse, type SseEvent } from "@/lib/sse";

const enc = new TextEncoder();

function sse(chunks: string[], status = 200): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { "content-type": "text/event-stream" } });
}

async function collect(chunks: string[]): Promise<SseEvent[]> {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sse(chunks)));
  const events: SseEvent[] = [];
  await streamSse("/v1/chat/stream", { body: { q: 1 } }, (e) => events.push(e));
  return events;
}

beforeEach(() => {
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok" } } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("streamSse", () => {
  it("parses status, token and done events in order", async () => {
    const events = await collect([
      'event: status\ndata: {"state":"thinking"}\n\n',
      'event: token\ndata: {"text":"Hel"}\n\n',
      'event: token\ndata: {"text":"lo"}\n\n',
      'event: done\ndata: {"message_id":"m1"}\n\n',
    ]);
    expect(events.map((e) => e.event)).toEqual(["status", "token", "token", "done"]);
    expect(events[1]?.data["text"]).toBe("Hel");
  });

  it("handles events split across chunks, including inside a line", async () => {
    const events = await collect([
      "event: tok",
      'en\ndata: {"text":"a',
      'b"}\n',
      "\nevent: done\ndata: {}\n\n",
    ]);
    expect(events.map((e) => e.event)).toEqual(["token", "done"]);
    expect(events[0]?.data["text"]).toBe("ab");
  });

  it("ignores ': ping' comments", async () => {
    const events = await collect([
      ": ping\n\n",
      'event: token\ndata: {"text":"x"}\n\n',
      ": ping\n\n",
      "event: done\ndata: {}\n\n",
    ]);
    expect(events.map((e) => e.event)).toEqual(["token", "done"]);
  });

  it("handles CRLF line endings", async () => {
    const events = await collect([
      'event: token\r\ndata: {"text":"x"}\r\n\r\n',
      "event: done\r\ndata: {}\r\n\r\n",
    ]);
    expect(events.map((e) => e.event)).toEqual(["token", "done"]);
  });

  it("joins multi-line data fields", async () => {
    const events = await collect([
      'event: token\ndata: {"text":\ndata: "multi"}\n\n',
      "event: done\ndata: {}\n\n",
    ]);
    expect(events[0]?.data["text"]).toBe("multi");
  });

  it("passes an error event through and does not add another", async () => {
    const events = await collect([
      'event: error\ndata: {"code":"rate_limited","message":"No"}\n\n',
    ]);
    expect(events.map((e) => e.event)).toEqual(["error"]);
    expect(events[0]?.data["code"]).toBe("rate_limited");
  });

  it("A12: a stream that closes without done or error ends with a synthetic internal_error", async () => {
    const events = await collect(['event: token\ndata: {"text":"partial"}\n\n']);
    expect(events.map((e) => e.event)).toEqual(["token", "error"]);
    expect(events[1]?.data["code"]).toBe("internal_error");
  });

  it("A12: an empty stream is an error, never a success", async () => {
    const events = await collect([]);
    expect(events.map((e) => e.event)).toEqual(["error"]);
  });

  it("skips malformed and unknown events without failing", async () => {
    const events = await collect([
      "event: token\ndata: not json\n\n",
      'event: mystery\ndata: {"a":1}\n\n',
      "event: token\ndata: [1,2]\n\n",
      "event: done\ndata: {}\n\n",
    ]);
    expect(events.map((e) => e.event)).toEqual(["done"]);
  });

  it("flushes a final event that has no trailing blank line", async () => {
    const events = await collect(["event: done\ndata: {}"]);
    expect(events.map((e) => e.event)).toEqual(["done"]);
  });

  it("rejects with ApiError on a non-2xx response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: "forbidden", message: "No" } }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const err = await streamSse("/v1/chat/stream", { body: {} }, () => undefined).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("sends the token, an event-stream Accept header and the Idempotency-Key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sse(["event: done\ndata: {}\n\n"]));
    vi.stubGlobal("fetch", fetchMock);
    await streamSse("/v1/chat/stream", { body: { q: 1 }, idempotencyKey: "k-1" }, () => undefined);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:8000/api/v1/chat/stream");
    expect(init.method).toBe("POST");
    const h = init.headers as Headers;
    expect(h.get("Authorization")).toBe("Bearer tok");
    expect(h.get("Accept")).toBe("text/event-stream");
    expect(h.get("Idempotency-Key")).toBe("k-1");
  });

  it("reports a mid-stream failure as an error event", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('event: token\ndata: {"text":"x"}\n\n'));
        controller.error(new TypeError("network lost"));
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { status: 200 })));
    const events: SseEvent[] = [];
    await streamSse("/v1/chat/stream", { body: {} }, (e) => events.push(e));
    // Whether the queued token is still delivered after controller.error() depends on the runtime,
    // so only the ending is asserted: exactly one error, last, and never a done.
    const kinds = events.map((e) => e.event);
    expect(kinds[kinds.length - 1]).toBe("error");
    expect(kinds.filter((k) => k === "error").length).toBe(1);
    expect(kinds).not.toContain("done");
    expect(events[events.length - 1]?.data["code"]).toBe("internal_error");
  });

  it("passes an abort through", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError")));
    const err = await streamSse("/v1/x", { body: {} }, () => undefined).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DOMException);
  });
});
