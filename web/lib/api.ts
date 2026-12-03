import { createClient } from "@/lib/supabase/browser";
import { env } from "@/lib/env";

export type ErrorEnvelope = {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown> | null;
    request_id?: string | null;
  };
};

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  requestId: string | null;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
    requestId: string | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

/** Fired on a 401 so the shell can show the session-expired modal (AUTH-L5). */
export const SESSION_EXPIRED_EVENT = "lumia:session-expired";

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export async function getAccessToken(): Promise<string | null> {
  const { data } = await createClient().auth.getSession();
  return data.session?.access_token ?? null;
}

export function apiUrl(path: string): string {
  return `${env.apiUrl}/api${path}`;
}

/** Turns a non-2xx response into an ApiError. Never throws anything else. */
export async function toApiError(res: Response): Promise<ApiError> {
  let envelope: Partial<ErrorEnvelope> | null = null;
  try {
    envelope = (await res.json()) as Partial<ErrorEnvelope>;
  } catch {
    envelope = null;
  }
  const e = envelope?.error;
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return new ApiError(
    res.status,
    typeof e?.code === "string" ? e.code : res.status >= 500 ? "internal_error" : "unknown_error",
    typeof e?.message === "string" ? e.message : "Something went wrong. Try again.",
    e?.details && typeof e.details === "object" ? e.details : {},
    typeof e?.request_id === "string" ? e.request_id : res.headers.get("x-request-id"),
  );
}

export async function buildHeaders(
  hasBody: boolean,
  idempotencyKey: string | undefined,
  extra?: Record<string, string>,
): Promise<Headers> {
  const token = await getAccessToken();
  if (!token) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    throw new ApiError(401, "unauthorized", "Your session has ended. Log in again.");
  }
  const headers = new Headers(extra);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Accept", "application/json");
  if (hasBody) headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  return headers;
}

export async function api<T>(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const hasBody = init.body !== undefined;
  const headers = await buildHeaders(hasBody, init.idempotencyKey);
  let res: Response;
  try {
    const req: RequestInit = {
      method: init.method ?? (hasBody ? "POST" : "GET"),
      headers,
      cache: "no-store",
    };
    if (hasBody) req.body = JSON.stringify(init.body);
    if (init.signal) req.signal = init.signal;
    res = await fetch(apiUrl(path), req);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "network_error", "Could not reach Lumia AI. Check your connection.");
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
