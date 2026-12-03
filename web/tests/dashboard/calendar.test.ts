import { describe, expect, it } from "vitest";
import {
  dayLabel,
  dayReminders,
  entriesByDate,
  hasOverdue,
  monthGrid,
  moveFocus,
} from "@/lib/dashboard/calendar";
import type { Reminder } from "@/lib/dashboard/types";

const r = (id: string, assignedDate: string, deadline: string): Reminder => ({
  id,
  type: "quiz",
  title: id,
  assignedDate,
  deadline,
  subjectId: null,
  completed: false,
});

describe("month grid (DSH-K1)", () => {
  it("starts on Monday and covers October 2026 in five weeks", () => {
    const weeks = monthGrid(2026, 10);
    expect(weeks).toHaveLength(5);
    expect(weeks[0]?.[0]?.iso).toBe("2026-09-28");
    expect(weeks[0]?.[3]).toEqual({ iso: "2026-10-01", day: 1, inMonth: true });
    expect(weeks[4]?.[6]?.iso).toBe("2026-11-01");
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });
  it("needs six weeks for November 2026 because it starts on a Sunday", () => {
    const weeks = monthGrid(2026, 11);
    expect(weeks).toHaveLength(6);
    expect(weeks[0]?.[6]?.iso).toBe("2026-11-01");
    expect(weeks[0]?.[0]?.inMonth).toBe(false);
  });
  it("handles February of a leap year", () => {
    const weeks = monthGrid(2028, 2);
    const inMonth = weeks.flat().filter((cell) => cell.inMonth);
    expect(inMonth).toHaveLength(29);
  });
});

describe("markers (DSH-K2, DSH-K4)", () => {
  const list = [
    r("a", "2026-10-10", "2026-10-28"),
    r("b", "2026-10-28", "2026-10-28"),
    r("c", "2026-10-28", "2026-10-30"),
  ];
  const map = entriesByDate(list);
  it("marks the deadline and the assigned date, without duplicates when equal", () => {
    expect(map.get("2026-10-28")?.deadlines.map((i) => i.id)).toEqual(["a", "b"]);
    expect(map.get("2026-10-28")?.starts.map((i) => i.id)).toEqual(["c"]);
    expect(map.get("2026-10-10")?.starts.map((i) => i.id)).toEqual(["a"]);
    expect(dayReminders(map.get("2026-10-28"))).toHaveLength(3);
    expect(dayReminders(undefined)).toEqual([]);
  });
  it("flags overdue deadlines", () => {
    expect(hasOverdue(map.get("2026-10-28"), "2026-10-29")).toBe(true);
    expect(hasOverdue(map.get("2026-10-28"), "2026-10-27")).toBe(false);
  });
});

describe("accessibility (DSH-K5)", () => {
  it("labels a day with its reminder count", () => {
    expect(dayLabel("2026-10-28", 2)).toBe("28 October 2026, 2 reminders");
    expect(dayLabel("2026-10-28", 1)).toBe("28 October 2026, 1 reminder");
    expect(dayLabel("2026-10-28", 0)).toBe("28 October 2026, no reminders");
  });
  it("moves focus with the arrow keys", () => {
    expect(moveFocus("2026-10-31", "ArrowRight")).toBe("2026-11-01");
    expect(moveFocus("2026-10-01", "ArrowLeft")).toBe("2026-09-30");
    expect(moveFocus("2026-10-10", "ArrowDown")).toBe("2026-10-17");
    expect(moveFocus("2026-10-10", "ArrowUp")).toBe("2026-10-03");
    expect(moveFocus("2026-10-10", "Enter")).toBeNull();
  });
});
