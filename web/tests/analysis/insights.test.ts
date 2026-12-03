import { describe, expect, it } from "vitest";
import { insightAction, parseAction, refreshMessage, splitInsight } from "@/lib/analysis/insights";

const course = "0b9f3f0e-7d6a-4a0e-9b4c-2f3a7c1d8e55";

describe("insight actions (ANL-T1)", () => {
  it("opens Chat with the right mode and the topic prefilled", () => {
    expect(insightAction("practice_topic", { topic: "recursion" })).toEqual({
      label: "Practice This Topic",
      href: "/chat?mode=code&topic=recursion",
    });
    expect(insightAction("take_quiz", { topic: "binary search" })).toEqual({
      label: "Take a Quiz",
      href: "/chat?mode=quiz&topic=binary%20search",
    });
    expect(insightAction("review_concept", { topic: "C++ pointers" })).toEqual({
      label: "Review Concept",
      href: "/chat?topic=C%2B%2B%20pointers",
    });
  });
  it("opens the course for Continue Course", () => {
    expect(insightAction("continue_course", { course_id: course })).toEqual({
      label: "Continue Course",
      href: `/courses/${course}`,
    });
  });
  it("offers no button when the required field is missing or invalid", () => {
    expect(insightAction("practice_topic", { topic: "  " })).toBeNull();
    expect(insightAction("continue_course", { course_id: "not-a-uuid" })).toBeNull();
    expect(insightAction("take_quiz", null)).toBeNull();
    expect(insightAction(null, { topic: "x" })).toBeNull();
  });
  it("accepts only the four known actions", () => {
    expect(parseAction("take_quiz")).toBe("take_quiz");
    expect(parseAction("delete_everything")).toBeNull();
    expect(parseAction(null)).toBeNull();
  });
});

describe("insight text and refresh (ANL-T1, ANL-T3)", () => {
  it("splits one or two observations at the blank line", () => {
    expect(splitInsight("First.\n\nSecond.")).toEqual(["First.", "Second."]);
    expect(splitInsight("Only one.")).toEqual(["Only one."]);
    expect(splitInsight("A\n\nB\n\nC")).toEqual(["A", "B"]);
    expect(splitInsight("  ")).toEqual([]);
  });
  it("explains why a refresh produced nothing", () => {
    expect(refreshMessage("generated")).toBeNull();
    expect(refreshMessage("no_new_evidence")).toContain("No new activity");
    expect(refreshMessage("insufficient_evidence")).toContain("more activities");
  });
});
