// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPracticeStorage,
  clearQuizAnswers,
  loadEditorText,
  loadQuizAnswers,
  saveEditorText,
  saveQuizAnswers,
} from "@/lib/practice/storage";
import { fenceCode } from "@/lib/practice/fence";

describe("sessionStorage mirror (SD6)", () => {
  beforeEach(() => clearPracticeStorage());

  it("round-trips editor text, including odd characters", () => {
    saveEditorText("t1", "print('héllo')\n\t```");
    expect(loadEditorText("t1")).toBe("print('héllo')\n\t```");
    expect(loadEditorText("other")).toBeNull();
  });

  it("round-trips quiz answers and keeps null for unanswered", () => {
    saveQuizAnswers("q1", { a: "x", b: null });
    expect(loadQuizAnswers("q1")).toEqual({ a: "x", b: null });
    clearQuizAnswers("q1");
    expect(loadQuizAnswers("q1")).toBeNull();
  });

  it("ignores stored garbage instead of failing", () => {
    window.sessionStorage.setItem("lumia:quiz:q1", "{not json");
    expect(loadQuizAnswers("q1")).toBeNull();
    window.sessionStorage.setItem("lumia:quiz:q2", "[1,2]");
    expect(loadQuizAnswers("q2")).toBeNull();
    window.sessionStorage.setItem("lumia:quiz:q3", JSON.stringify({ a: 5, b: "ok", c: null }));
    expect(loadQuizAnswers("q3")).toEqual({ b: "ok", c: null });
  });

  it("clears only its own keys", () => {
    window.sessionStorage.setItem("unrelated", "keep");
    saveEditorText("t1", "x");
    clearPracticeStorage();
    expect(loadEditorText("t1")).toBeNull();
    expect(window.sessionStorage.getItem("unrelated")).toBe("keep");
    window.sessionStorage.removeItem("unrelated");
  });
});

describe("solution code fence", () => {
  it("cannot be closed early by backticks in the code", () => {
    expect(fenceCode("x = 1", "python")).toBe("```python\nx = 1\n```");
    expect(fenceCode("a ``` b", "java")).toBe("````java\na ``` b\n````");
    expect(fenceCode("`````", "cpp").startsWith("``````cpp")).toBe(true);
  });
});
