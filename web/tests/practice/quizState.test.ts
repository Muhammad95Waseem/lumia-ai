import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  answeredCount,
  buildAnswers,
  firstUnansweredIndex,
  initQuizState,
  isLastQuestion,
  navigatorStatus,
  quizReducer,
  sanitizeAnswers,
  unansweredIndexes,
  type QuizState,
} from "@/lib/practice/quizState";
import { quiz, quizResult } from "./helpers";

const start = (resume?: Record<string, string | null>): QuizState => initQuizState(quiz(4), resume);
const pick = (s: QuizState, q: string, o: string) =>
  quizReducer(s, { type: "select", questionId: q, optionId: o });

describe("quiz state machine (QZ-5, QZ-6, QZ-9)", () => {
  it("starts on the first question with nothing answered", () => {
    const s = start();
    expect(s.index).toBe(0);
    expect(s.phase).toBe("answering");
    expect(answeredCount(s)).toBe(0);
    expect(unansweredIndexes(s)).toEqual([0, 1, 2, 3]);
  });

  it("selects one option per question and lets the user change it", () => {
    let s = pick(start(), "q1", "a1");
    expect(s.answers.q1).toBe("a1");
    s = pick(s, "q1", "c1");
    expect(s.answers.q1).toBe("c1");
    expect(answeredCount(s)).toBe(1);
  });

  it("ignores an option that does not belong to the question, or a question that does not exist", () => {
    const s = start();
    expect(pick(s, "q1", "a2")).toBe(s);
    expect(pick(s, "nope", "a1")).toBe(s);
  });

  it("navigates with Back, Next and the navigator, and stays inside the quiz", () => {
    let s = start();
    s = quizReducer(s, { type: "back" });
    expect(s.index).toBe(0);
    s = quizReducer(s, { type: "goto", index: 2 });
    expect(s.index).toBe(2);
    s = quizReducer(s, { type: "next" });
    s = quizReducer(s, { type: "next" });
    expect(s.index).toBe(3);
    expect(isLastQuestion(s)).toBe(true);
    expect(quizReducer(s, { type: "goto", index: 99 }).index).toBe(3);
    expect(quizReducer(s, { type: "goto", index: -4 }).index).toBe(0);
  });

  it("marks the navigator: current, answered, open", () => {
    let s = pick(start(), "q1", "a1");
    s = quizReducer(s, { type: "goto", index: 2 });
    expect([0, 1, 2, 3].map((i) => navigatorStatus(s, i))).toEqual([
      "answered",
      "open",
      "current",
      "open",
    ]);
    expect(unansweredIndexes(s)).toEqual([1, 2, 3]);
  });

  it("the submit body lists every question, with null for the unanswered ones (QZ-10)", () => {
    expect(buildAnswers(pick(start(), "q2", "b2"))).toEqual({
      q1: null,
      q2: "b2",
      q3: null,
      q4: null,
    });
  });

  it("opens the summary and the confirmation, and closes them", () => {
    let s = quizReducer(start(), { type: "open_summary" });
    expect(s.dialog).toBe("summary");
    s = quizReducer(s, { type: "open_confirm" });
    expect(s.dialog).toBe("confirm");
    expect(quizReducer(s, { type: "close_dialog" }).dialog).toBe("none");
    expect(
      quizReducer(quizReducer(s, { type: "open_summary" }), { type: "goto", index: 1 }).dialog,
    ).toBe("none");
  });

  it("locks the answers while and after submitting; the attempt is final", () => {
    let s = pick(start(), "q1", "a1");
    s = quizReducer(s, { type: "submit_start" });
    expect(s.phase).toBe("submitting");
    expect(pick(s, "q1", "b1")).toBe(s);
    expect(quizReducer(s, { type: "next" })).toBe(s);
    expect(quizReducer(s, { type: "submit_start" })).toBe(s); // a second click does nothing
    s = quizReducer(s, { type: "submit_ok", result: quizResult() });
    expect(s.phase).toBe("submitted");
    expect(s.result?.percent).toBe(33);
    expect(pick(s, "q1", "b1")).toBe(s);
  });

  it("a failed submit returns to answering and keeps every answer", () => {
    let s = pick(start(), "q1", "a1");
    s = quizReducer(s, { type: "submit_start" });
    s = quizReducer(s, { type: "submit_failed", error: new ApiError(503, "internal_error", "x") });
    expect(s.phase).toBe("answering");
    expect(s.answers.q1).toBe("a1");
    expect(s.error?.code).toBe("internal_error");
    expect(quizReducer(s, { type: "submit_start" }).phase).toBe("submitting");
  });

  it("ignores a result that arrives when no submit is running", () => {
    const s = start();
    expect(quizReducer(s, { type: "submit_ok", result: quizResult() })).toBe(s);
  });
});

describe("restoring an unfinished quiz (QZ-16, QZ-17)", () => {
  it("restores the answers and opens at the first unanswered question", () => {
    const s = start({ q1: "a1", q2: "b2" });
    expect(s.answers).toEqual({ q1: "a1", q2: "b2", q3: null, q4: null });
    expect(s.index).toBe(2);
  });

  it("drops answers for questions or options that no longer exist", () => {
    expect(sanitizeAnswers(quiz(2), { q1: "a1", ghost: "x", q2: "zzz" })).toEqual({
      q1: "a1",
      q2: null,
    });
  });

  it("starts at the beginning when everything was answered", () => {
    expect(firstUnansweredIndex(["q1", "q2"], { q1: "a1", q2: "b2" })).toBe(0);
  });
});
