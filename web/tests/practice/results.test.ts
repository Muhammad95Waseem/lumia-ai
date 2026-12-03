import { describe, expect, it } from "vitest";
import {
  countsLine,
  reviewInChatHref,
  reviewRows,
  reviewStatus,
  scoreLine,
  topicBreakdown,
  weakAreasQuizHref,
  weakTopics,
} from "@/lib/practice/results";
import { quiz, quizResult } from "./helpers";

describe("results (QZ-12, QZ-13)", () => {
  it("regroups the server's verdicts by topic without recomputing the score", () => {
    const result = quizResult();
    expect(topicBreakdown(quiz(), result)).toEqual([
      { topic: "Loops", correct: 1, total: 2, percent: 50 },
      { topic: "Complexity", correct: 0, total: 1, percent: 0 },
    ]);
    expect(result.percent).toBe(33);
  });

  it("calls a topic weak only with real evidence: one wrong answer is not a weakness", () => {
    expect(weakTopics([{ topic: "A", correct: 2, total: 3, percent: 67 }])).toEqual([]);
    expect(weakTopics([{ topic: "A", correct: 0, total: 1, percent: 0 }])).toEqual([]);
    expect(weakTopics([{ topic: "A", correct: 1, total: 3, percent: 33 }])).toEqual(["A"]);
    expect(weakTopics([{ topic: "A", correct: 1, total: 2, percent: 50 }])).toEqual(["A"]);
    expect(weakTopics([{ topic: "A", correct: 4, total: 6, percent: 67 }])).toEqual(["A"]);
  });

  it("builds a review row per question with your answer and the correct one", () => {
    const rows = reviewRows(quiz(), quizResult());
    expect(rows.map((r) => r.status)).toEqual(["correct", "incorrect", "unanswered"]);
    expect(rows[1]?.selected).toEqual({ id: "a2", label: "A", text: "Option wrong a" });
    expect(rows[1]?.correct).toEqual({ id: "b2", label: "B", text: "Option right b" });
    expect(rows[1]?.explanation).toBe("Adjacent elements are compared.");
    expect(rows[2]?.selected).toBeNull();
  });

  it("skips a question the result has no verdict for", () => {
    const partial = { ...quizResult(), items: quizResult().items.slice(0, 1) };
    expect(reviewRows(quiz(), partial)).toHaveLength(1);
  });

  it("classifies an item", () => {
    expect(
      reviewStatus({
        question_id: "q",
        selected: null,
        correct: false,
        correct_option_id: "x",
        explanation: "",
      }),
    ).toBe("unanswered");
    expect(
      reviewStatus({
        question_id: "q",
        selected: "a",
        correct: false,
        correct_option_id: "x",
        explanation: "",
      }),
    ).toBe("incorrect");
    expect(
      reviewStatus({
        question_id: "q",
        selected: "a",
        correct: true,
        correct_option_id: "a",
        explanation: "",
      }),
    ).toBe("correct");
  });

  it("writes the summary lines", () => {
    expect(scoreLine({ correct: 7, total: 10 })).toBe("7 of 10 correct");
    expect(countsLine({ correct: 8, incorrect: 2, unanswered: 0 })).toBe(
      "8 correct · 2 incorrect · 0 unanswered",
    );
  });

  it("opens the chat pre-filled, never sending anything", () => {
    expect(weakAreasQuizHref(["Loops", "Sorting"], "T")).toBe(
      "/chat?mode=quiz&topic=Quiz%20me%20on%20Loops%2C%20Sorting",
    );
    expect(weakAreasQuizHref([], "Sorting basics")).toBe(
      "/chat?mode=quiz&topic=Quiz%20me%20on%20Sorting%20basics",
    );
    expect(reviewInChatHref([], "Bubble Sort")).toBe(
      "/chat?topic=Help%20me%20review%20Bubble%20Sort",
    );
  });
});
