import { describe, expect, it } from "vitest";
import {
  addDays,
  dateHeading,
  diffDays,
  formatDmy,
  longDate,
  monthLabel,
  parseDmy,
  parseIso,
  relativeDue,
  relativeUpdated,
  shiftMonth,
  todayIn,
  weekdayIndex,
} from "@/lib/dashboard/dates";

describe("calendar dates", () => {
  it("parses real ISO dates only", () => {
    expect(parseIso("2026-10-28")).toEqual({ y: 2026, m: 10, d: 28 });
    expect(parseIso("2026-02-30")).toBeNull();
    expect(parseIso("2026-13-01")).toBeNull();
    expect(parseIso("28/10/2026")).toBeNull();
  });
  it("parses DD/MM/YYYY strictly (DSH-M1)", () => {
    expect(parseDmy("28/10/2026")).toBe("2026-10-28");
    expect(parseDmy("1/2/2026")).toBe("2026-02-01");
    expect(parseDmy("28-10-2026")).toBe("2026-10-28");
    expect(parseDmy("31/02/2026")).toBeNull();
    expect(parseDmy("29/02/2027")).toBeNull();
    expect(parseDmy("29/02/2028")).toBe("2028-02-29");
    expect(parseDmy("2026")).toBeNull();
    expect(parseDmy("")).toBeNull();
  });
  it("formats and labels dates", () => {
    expect(formatDmy("2026-10-05")).toBe("05/10/2026");
    expect(longDate("2026-10-18")).toBe("18 October 2026");
    expect(monthLabel(2026, 10)).toBe("October 2026");
    expect(formatDmy("nope")).toBe("");
  });
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(diffDays("2026-10-27", "2026-11-03")).toBe(7);
    expect(diffDays("2026-10-27", "2026-10-26")).toBe(-1);
  });
  it("starts the week on Monday", () => {
    expect(weekdayIndex("2026-10-26")).toBe(0);
    expect(weekdayIndex("2026-11-01")).toBe(6);
  });
  it("shifts months", () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ y: 2027, m: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ y: 2025, m: 12 });
    expect(shiftMonth(2026, 10, 0)).toEqual({ y: 2026, m: 10 });
  });
  it("takes today from the user time zone", () => {
    const instant = new Date("2026-11-28T20:00:00Z");
    expect(todayIn("UTC", instant)).toBe("2026-11-28");
    expect(todayIn("Asia/Karachi", instant)).toBe("2026-11-29");
    expect(todayIn("America/Los_Angeles", instant)).toBe("2026-11-28");
    expect(todayIn("Not/AZone", instant)).toBe("2026-11-28");
  });
});

describe("relative due date (DSH-R1, UX-13)", () => {
  const today = "2026-10-27"; // Tuesday
  it("says Today and Tomorrow", () => {
    expect(relativeDue("2026-10-27", today)).toBe("Today");
    expect(relativeDue("2026-10-28", today)).toBe("Tomorrow");
  });
  it("uses a weekday within the next days", () => {
    expect(relativeDue("2026-10-29", today)).toBe("Thu");
    expect(relativeDue("2026-11-02", today)).toBe("Mon");
  });
  it("uses DD/MM/YYYY from seven days on and for past dates", () => {
    expect(relativeDue("2026-11-03", today)).toBe("03/11/2026");
    expect(relativeDue("2026-10-26", today)).toBe("26/10/2026");
  });
  it("words an update date", () => {
    expect(relativeUpdated("2026-10-27", today)).toBe("today");
    expect(relativeUpdated("2026-10-26", today)).toBe("yesterday");
    expect(relativeUpdated("2026-10-20", today)).toBe("20/10/2026");
  });
});

describe("greeting date", () => {
  it("names the weekday, day and month", () => {
    expect(dateHeading("2026-11-17")).toBe("Tuesday, 17 November");
    expect(dateHeading("bad")).toBe("");
  });
});
