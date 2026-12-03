import { describe, expect, it } from "vitest";
import { parseCard, parseDone, parseModeError } from "@/lib/chat/events";
import { cardFromRow } from "@/lib/chat/rows";
import { cardSubtitle, dedupeCards } from "@/lib/chat/cards";
import { card, resource } from "./helpers";

const rawCard = {
  id: "r1",
  kind: "task",
  ref_id: null,
  title: "Bubble Sort",
  summary: { language: "python" },
  state: "available",
  href: "/sandbox",
};

describe("the done event (SD3)", () => {
  it("reads the cards, the failed modes, the offer and the quota", () => {
    const done = parseDone({
      message_id: "m1",
      resources: [rawCard],
      usage: {
        remaining: { chat_daily: 12, junk: "x" },
        errors: [{ mode: "quiz", code: "ai_busy", message: "busy" }],
        offer: { modes: ["quiz"], topic: "sql joins" },
      },
    });
    expect(done.messageId).toBe("m1");
    expect(done.cards).toHaveLength(1);
    expect(done.errors).toEqual([{ mode: "quiz", code: "ai_busy", message: "busy" }]);
    expect(done.offer).toEqual({ modes: ["quiz"], topic: "sql joins" });
    expect(done.remaining).toEqual({ chat_daily: 12 });
    expect(done.clarify).toBeNull();
  });

  it("reads the clarifying question marker", () => {
    expect(
      parseDone({ message_id: "m", resources: [], usage: { clarify: { modes: ["code"] } } })
        .clarify,
    ).toEqual({ modes: ["code"] });
    expect(
      parseDone({ message_id: "m", resources: [], usage: { clarify: { modes: [] } } }).clarify,
    ).toBeNull();
  });

  it("survives a payload with nothing in it", () => {
    const done = parseDone({});
    expect(done.cards).toEqual([]);
    expect(done.errors).toEqual([]);
    expect(done.offer).toBeNull();
    expect(done.messageId).toBeNull();
  });

  it("drops cards that are malformed or link somewhere else", () => {
    expect(parseCard({ ...rawCard, href: "//evil.example/x" })).toBeNull();
    expect(parseCard({ ...rawCard, href: "https://evil.example/x" })).toBeNull();
    expect(parseCard({ ...rawCard, href: "/x\\y" })).toBeNull();
    expect(parseCard({ ...rawCard, kind: "video" })).toBeNull();
    expect(parseCard({ ...rawCard, state: "gone" })).toBeNull();
    expect(parseCard({ ...rawCard, summary: null })).toBeNull();
    expect(parseCard(null)).toBeNull();
    expect(parseCard(rawCard)?.href).toBe("/sandbox");
  });

  it("reads a failed mode even when the entry is incomplete", () => {
    expect(parseModeError({ mode: "code" })).toEqual({
      mode: "code",
      code: "internal_error",
      message: "",
    });
    expect(parseModeError({ code: "ai_busy", message: "m" })).toEqual({
      mode: null,
      code: "ai_busy",
      message: "m",
    });
    expect(parseModeError("nope")).toBeNull();
  });
});

describe("result cards (CHAT-12)", () => {
  it("derives the link and title of a stored card from the reference and summary", () => {
    expect(cardFromRow(resource("task", "a", null)).href).toBe("/sandbox");
    expect(cardFromRow(resource("quiz", "b", null)).href).toBe("/quiz");
    expect(cardFromRow(resource("course", "c", null)).href).toBe("/courses/c1");
    expect(
      cardFromRow({ ...resource("quiz", "b", null), summary: { title: "Sorting basics" } }).title,
    ).toBe("Sorting basics");
    expect(cardFromRow(resource("quiz", "b", null)).title).toBe("Quiz");
  });

  it("describes a card from its summary", () => {
    expect(cardSubtitle(card("task", "t", { summary: { language: "cpp" } }))).toBe("C++");
    expect(cardSubtitle(card("quiz", "q", { summary: { question_count: 10 } }))).toBe(
      "10 questions",
    );
    expect(cardSubtitle(card("quiz", "q", { summary: { question_count: 1 } }))).toBe("1 question");
    expect(cardSubtitle(card("quiz", "q"))).toBeNull();
  });

  it("shows a card once", () => {
    expect(dedupeCards([card("quiz", "q"), card("quiz", "q"), card("task", "t")])).toHaveLength(2);
  });
});
