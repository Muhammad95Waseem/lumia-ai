import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  friendlyMessage,
  infoFromCode,
  isAbortError,
  isRetryable,
  toErrorInfo,
} from "@/lib/chat/errors";

describe("error mapping", () => {
  it("keeps the code of an ApiError and its request id", () => {
    const info = toErrorInfo(new ApiError(503, "ai_unavailable", "raw", {}, "req-1"));
    expect(info.code).toBe("ai_unavailable");
    expect(info.requestId).toBe("req-1");
    expect(info.status).toBe(503);
    expect(info.message).toBe(friendlyMessage("ai_unavailable"));
  });

  it("keeps the server message for codes without a friendly text", () => {
    expect(toErrorInfo(new ApiError(422, "validation_error", "Title is too long")).message).toBe(
      "Title is too long",
    );
    expect(friendlyMessage("something_new")).toBe("Something went wrong. Try again.");
  });

  it("is not fooled by prototype keys", () => {
    expect(friendlyMessage("constructor")).toBe("Something went wrong. Try again.");
    expect(isRetryable("constructor")).toBe(false);
  });

  it("maps a failed fetch to 'network' and an abort to 'aborted'", () => {
    expect(toErrorInfo(new TypeError("Failed to fetch")).code).toBe("network");
    const abort = Object.assign(new Error("x"), { name: "AbortError" });
    expect(isAbortError(abort)).toBe(true);
    expect(toErrorInfo(abort).code).toBe("aborted");
    expect(toErrorInfo("weird").code).toBe("internal_error");
  });

  it("offers Retry for busy and unavailable services but not for limits or validation", () => {
    for (const code of [
      "ai_busy",
      "ai_unavailable",
      "sandbox_busy",
      "sandbox_unavailable",
      "network",
      "stream_closed",
    ]) {
      expect(isRetryable(code)).toBe(true);
    }
    for (const code of ["limit_reached", "validation_error", "not_found", "idempotency_conflict"]) {
      expect(isRetryable(code)).toBe(false);
    }
    expect(infoFromCode("ai_busy").message).toBe("AI is busy. Retry in a minute.");
  });
});
