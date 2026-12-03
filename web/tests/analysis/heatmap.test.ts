import { describe, expect, it } from "vitest";
import {
  breakdownLines,
  countsFromBreakdown,
  dayAriaLabel,
  isFuture,
  monthBounds,
  monthOptions,
  parseDay,
  parseMonth,
  resolveMonth,
  totalActivities,
} from "@/lib/analysis/heatmap";

describe("day counts from points (ANL-H2, ANL-H4)", () => {
  it("divides points by the event weight", () => {
    const counts = countsFromBreakdown({
      reading_completed: 2,
      quiz_submitted: 4,
      coding_submitted: 2,
      coding_first_pass: 1,
    });
    expect(counts).toEqual({ readings: 2, quizzes: 2, tasks: 1, firstPasses: 1 });
    expect(totalActivities(counts)).toBe(5);
  });
  it("treats absent keys and a missing breakdown as zero", () => {
    expect(countsFromBreakdown({ quiz_submitted: 2 })).toEqual({
      readings: 0,
      quizzes: 1,
      tasks: 0,
      firstPasses: 0,
    });
    expect(countsFromBreakdown(null)).toEqual({
      readings: 0,
      quizzes: 0,
      tasks: 0,
      firstPasses: 0,
    });
    expect(totalActivities(countsFromBreakdown(null))).toBe(0);
  });
  it("lists only the non-zero lines with the PRD wording", () => {
    const lines = breakdownLines({ readings: 1, quizzes: 1, tasks: 2, firstPasses: 0 });
    expect(lines).toEqual([
      { label: "Programming tasks submitted", count: 2 },
      { label: "Quizzes submitted", count: 1 },
      { label: "Course readings completed", count: 1 },
    ]);
  });
  it("parses a daily_activity row and rejects an invalid level", () => {
    expect(
      parseDay({ local_date: "2026-10-18", points: 7, level: 3, breakdown: { quiz_submitted: 2 } })
        ?.level,
    ).toBe(3);
    expect(parseDay({ local_date: "2026-10-18", points: 7, level: 9, breakdown: {} })).toBeNull();
    expect(parseDay({ points: 7, level: 3 })).toBeNull();
  });
  it("words a day for assistive technology", () => {
    expect(dayAriaLabel("18 October 2026", 3, 4)).toBe("18 October 2026, level 3, 4 activities");
    expect(dayAriaLabel("1 October 2026", 0, 1)).toBe("1 October 2026, level 0, 1 activity");
  });
});

describe("months (ANL-H1, ANL-H6)", () => {
  it("gives the first and last day of a month", () => {
    expect(monthBounds(2026, 2)).toEqual({ first: "2026-02-01", last: "2026-02-28" });
    expect(monthBounds(2028, 2).last).toBe("2028-02-29");
  });
  it("parses the month parameter strictly", () => {
    expect(parseMonth("2026-10")).toEqual({ y: 2026, m: 10 });
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("2026-1")).toBeNull();
    expect(parseMonth(undefined)).toBeNull();
  });
  it("defaults to the current month and stays inside the first activity and now", () => {
    const today = "2026-11-28";
    expect(resolveMonth(undefined, today, "2026-09-03")).toEqual({ y: 2026, m: 11 });
    expect(resolveMonth("2026-10", today, "2026-09-03")).toEqual({ y: 2026, m: 10 });
    expect(resolveMonth("2026-08", today, "2026-09-03")).toEqual({ y: 2026, m: 11 });
    expect(resolveMonth("2027-01", today, "2026-09-03")).toEqual({ y: 2026, m: 11 });
    expect(resolveMonth("2026-10", today, null)).toEqual({ y: 2026, m: 11 });
  });
  it("lists months from now back to the first activity", () => {
    const options = monthOptions("2026-11-28", "2026-09-03");
    expect(options.map((option) => option.value)).toEqual(["2026-11", "2026-10", "2026-09"]);
    expect(options[0]?.label).toBe("November 2026");
    expect(monthOptions("2026-11-28", null).map((option) => option.value)).toEqual(["2026-11"]);
  });
  it("marks future dates", () => {
    expect(isFuture("2026-11-29", "2026-11-28")).toBe(true);
    expect(isFuture("2026-11-28", "2026-11-28")).toBe(false);
  });
});
