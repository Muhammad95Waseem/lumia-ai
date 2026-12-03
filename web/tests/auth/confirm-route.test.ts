// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const supa = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  signOut: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    supa.createClient();
    return { auth: { verifyOtp: supa.verifyOtp, signOut: supa.signOut } };
  },
}));

import { GET, POST } from "@/app/auth/confirm/route";

const ORIGIN = "http://localhost:3000";
const TOKEN = "abcdef0123456789abcdef0123456789";

function get(query: string): NextRequest {
  return new NextRequest(`${ORIGIN}/auth/confirm${query}`);
}
function post(body: unknown, headers: Record<string, string> = { origin: ORIGIN }): NextRequest {
  return new NextRequest(`${ORIGIN}/auth/confirm`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  supa.verifyOtp.mockResolvedValue({ data: {}, error: null });
  supa.signOut.mockResolvedValue({ error: null });
});

describe("GET /auth/confirm (never verifies)", () => {
  it("forwards to the confirm page with the token in the fragment", () => {
    const res = GET(get(`?token_hash=${TOKEN}&type=signup`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      `${ORIGIN}/confirm-email#token_hash=${TOKEN}&type=signup`,
    );
  });

  it("does not talk to the identity service, so a link scanner cannot use the token up (AUTH-S12)", () => {
    GET(get(`?token_hash=${TOKEN}&type=signup`));
    expect(supa.createClient).not.toHaveBeenCalled();
    expect(supa.verifyOtp).not.toHaveBeenCalled();
  });

  it("keeps the token out of the query string and out of Referer", () => {
    const res = GET(get(`?token_hash=${TOKEN}&type=signup`));
    expect(new URL(res.headers.get("location") as string).search).toBe("");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["no token", "?type=signup"],
    ["no type", `?token_hash=${TOKEN}`],
    ["a recovery type", `?token_hash=${TOKEN}&type=recovery`],
    ["an email_change type", `?token_hash=${TOKEN}&type=email_change`],
    ["a too-short token", "?token_hash=abc&type=signup"],
    [
      "unsafe characters",
      `?token_hash=${encodeURIComponent("abc<script>alert(1)</script>xx")}&type=signup`,
    ],
    ["a path trick", `?token_hash=${encodeURIComponent("../../etc/passwd/aaaaaaaa")}&type=signup`],
  ])("sends %s to login with a link error", (_name, query) => {
    const res = GET(get(query));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/login?error=link`);
  });
});

describe("POST /auth/confirm (verifies)", () => {
  it("verifies the token and signs the person out again, so they log in explicitly", async () => {
    const res = await POST(post({ token_hash: TOKEN, type: "signup" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(supa.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: TOKEN });
    expect(supa.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(supa.verifyOtp.mock.invocationCallOrder[0]).toBeLessThan(
      supa.signOut.mock.invocationCallOrder[0] ?? 0,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects a request from another origin before touching the identity service", async () => {
    const res = await POST(
      post({ token_hash: TOKEN, type: "signup" }, { origin: "https://evil.example" }),
    );
    expect(res.status).toBe(403);
    expect(supa.verifyOtp).not.toHaveBeenCalled();
  });

  it("rejects a request without an Origin header", async () => {
    const res = await POST(post({ token_hash: TOKEN, type: "signup" }, {}));
    expect(res.status).toBe(403);
    expect(supa.verifyOtp).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", "{nope"],
    ["a missing token", { type: "signup" }],
    ["a non-string token", { token_hash: 123456789012345678, type: "signup" }],
    ["a bad token", { token_hash: "a b c", type: "signup" }],
    ["a recovery type", { token_hash: TOKEN, type: "recovery" }],
    ["null", "null"],
  ])("returns 400 for %s", async (_name, body) => {
    const res = await POST(post(body));
    expect(res.status).toBe(400);
    expect((await res.json()).ok).toBe(false);
    expect(supa.verifyOtp).not.toHaveBeenCalled();
  });

  it("reports an expired or used token as 400 without signing out", async () => {
    supa.verifyOtp.mockResolvedValue({
      data: {},
      error: { status: 403, code: "otp_expired", message: "Email link is invalid or has expired" },
    });
    const res = await POST(post({ token_hash: TOKEN, type: "signup" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, code: "expired" });
    expect(supa.signOut).not.toHaveBeenCalled();
  });

  it("reports rate limiting as 429", async () => {
    supa.verifyOtp.mockResolvedValue({
      data: {},
      error: { status: 429, code: "over_request_rate_limit", message: "x" },
    });
    const res = await POST(post({ token_hash: TOKEN, type: "signup" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false, code: "rate_limited" });
  });

  it("never returns provider error text", async () => {
    supa.verifyOtp.mockResolvedValue({
      data: {},
      error: { status: 500, code: "unexpected_failure", message: "SECRET internal detail" },
    });
    const res = await POST(post({ token_hash: TOKEN, type: "signup" }));
    expect(JSON.stringify(await res.json())).not.toContain("SECRET");
  });
});
