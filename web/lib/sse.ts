import { ApiError, apiUrl, buildHeaders, toApiError } from "@/lib/api";

export type SseEvent = {
  event: "status" | "token" | "done" | "error";
  data: Record<string, unknown>;
};

const KNOWN = new Set(["status", "token", "done", "error"]);

/** Parses one SSE block (lines between blank lines). Comments (": ping") and unknown events yield null. */
function parseBlock(block: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const raw of block.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "" || line.startsWith(":")) continue;
    const i = line.indexOf(":");
    const field = i === -1 ? line : line.slice(0, i);
    let value = i === -1 ? "" : line.slice(i + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  if (!KNOWN.has(event) || data.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(data.join("\n"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return { event: event as SseEvent["event"], data: parsed as Record<string, unknown> };
  } catch {
    return null;
  }
}

export async function streamSse(
  path: string,
  init: { body: unknown; idempotencyKey?: string; signal?: AbortSignal },
  onEvent: (e: SseEvent) => void,
): Promise<void> {
  const headers = await buildHeaders(true, init.idempotencyKey, { Accept: "text/event-stream" });
  headers.set("Accept", "text/event-stream");

  let res: Response;
  try {
    const req: RequestInit = {
      method: "POST",
      headers,
      body: JSON.stringify(init.body),
      cache: "no-store",
    };
    if (init.signal) req.signal = init.signal;
    res = await fetch(apiUrl(path), req);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "network_error", "Could not reach Lumia AI. Check your connection.");
  }
  if (!res.ok) throw await toApiError(res);
  if (!res.body) {
    throw new ApiError(res.status, "internal_error", "The response had no content.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminal = false;

  const emit = (block: string): void => {
    const e = parseBlock(block);
    if (!e) return;
    if (e.event === "done" || e.event === "error") terminal = true;
    onEvent(e);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let idx = buffer.indexOf("\n\n");
      while (idx !== -1) {
        emit(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
        idx = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (buffer.trim() !== "") emit(buffer);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    if (!terminal) {
      terminal = true;
      onEvent({
        event: "error",
        data: { code: "internal_error", message: "The connection was interrupted." },
      });
    }
    return;
  }

  // A12: a stream that ends without done or error is reported as an error, never as success.
  if (!terminal) {
    onEvent({
      event: "error",
      data: { code: "internal_error", message: "The response ended unexpectedly." },
    });
  }
}
