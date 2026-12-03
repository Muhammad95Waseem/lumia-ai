import { describe, expect, it } from "vitest";
import { MAX_PROMPT_LENGTH, buildChatPrefillHref, parsePrefill } from "@/lib/chat/prefill";

describe("chat prefill link (SD3)", () => {
  it("builds and parses a link without losing special characters", () => {
    const href = buildChatPrefillHref("quiz", "SQL joins & more: 100% “fun”");
    expect(href.startsWith("/chat?mode=quiz&topic=")).toBe(true);
    const params = new URL(href, "https://lumia.test").searchParams;
    expect(parsePrefill(params)).toEqual({
      modes: ["quiz"],
      topic: "SQL joins & more: 100% “fun”",
    });
  });

  it("omits what is empty", () => {
    expect(buildChatPrefillHref(null, "")).toBe("/chat");
    expect(buildChatPrefillHref("code", "")).toBe("/chat?mode=code");
    expect(buildChatPrefillHref(null, "hello")).toBe("/chat?topic=hello");
  });

  it("ignores unknown modes and empty links", () => {
    expect(parsePrefill(new URLSearchParams("mode=evil"))).toBeNull();
    expect(parsePrefill(new URLSearchParams(""))).toBeNull();
    expect(parsePrefill(new URLSearchParams("mode=evil&topic=hi"))).toEqual({
      modes: [],
      topic: "hi",
    });
  });

  it("caps the topic at the message limit", () => {
    const parsed = parsePrefill(new URLSearchParams({ topic: "x".repeat(MAX_PROMPT_LENGTH + 50) }));
    expect(parsed?.topic.length).toBe(MAX_PROMPT_LENGTH);
  });
});
