// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth }) }));

import { api, ApiError, newIdempotencyKey } from "@/lib/api";

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

beforeEach(() => {
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "tok-123" } } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("api()", () => {
  it("sends the bearer token to NEXT_PUBLIC_API_URL + /api and returns the JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await api<{ ok: boolean }>("/v1/thing");
    expect(out).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:8000/api/v1/thing");
    expect(init.method).toBe("GET");
    expect((init.headers as Headers).get("Authorization")).toBe("Bearer tok-123");
  });

  it("POSTs a JSON body and sends the Idempotency-Key when given", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ id: 1 }, 201));
    vi.stubGlobal("fetch", fetchMock);
    const key = newIdempotencyKey();
    await api("/v1/thing", { body: { a: 1 }, idempotencyKey: key });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"a":1}');
    expect((init.headers as Headers).get("Content-Type")).toBe("application/json");
    expect((init.headers as Headers).get("Idempotency-Key")).toBe(key);
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("honours an explicit method", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await api("/v1/account", { method: "DELETE", body: { confirmation: "DELETE" } });
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].method).toBe("DELETE");
  });

  it("returns undefined for 204", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    expect(await api("/v1/thing", { method: "DELETE" })).toBeUndefined();
  });

  it("parses the error envelope into ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json(
          {
            error: {
              code: "rate_limited",
              message: "Slow down",
              details: { resets_at: "2026-11-28T10:00:00Z" },
              request_id: "r-1",
            },
          },
          429,
        ),
      ),
    );
    const err = await api("/v1/thing").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(429);
    expect(e.code).toBe("rate_limited");
    expect(e.message).toBe("Slow down");
    expect(e.details["resets_at"]).toBe("2026-11-28T10:00:00Z");
    expect(e.requestId).toBe("r-1");
  });

  it("copes with a non-JSON error body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>Bad gateway</html>", {
          status: 502,
          headers: { "x-request-id": "gw-1" },
        }),
      ),
    );
    const e = (await api("/v1/thing").catch((x: unknown) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(502);
    expect(e.code).toBe("internal_error");
    expect(e.message).not.toContain("html");
    expect(e.requestId).toBe("gw-1");
  });

  it("turns a network failure into ApiError status 0", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const e = (await api("/v1/thing").catch((x: unknown) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(0);
    expect(e.code).toBe("network_error");
  });

  it("passes an abort through unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError")));
    const e = await api("/v1/thing").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DOMException);
  });

  it("fails with 401 and does not call the API when there is no session", async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const e = (await api("/v1/thing").catch((x: unknown) => x)) as ApiError;
    expect(e.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
