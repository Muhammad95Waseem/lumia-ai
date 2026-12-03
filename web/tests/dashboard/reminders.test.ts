import { describe, expect, it } from "vitest";
import {
  countActive,
  filterReminders,
  groupReminders,
  nearestActive,
  reminderStatus,
} from "@/lib/dashboard/reminders";
import type { Reminder } from "@/lib/dashboard/types";

const today = "2026-10-27";
const r = (id: string, deadline: string, overrides: Partial<Reminder> = {}): Reminder => ({
  id,
  type: "assignment",
  title: `Title ${id}`,
  assignedDate: "2026-10-01",
  deadline,
  subjectId: null,
  completed: false,
  ...overrides,
});

describe("reminder status (DSH-R4)", () => {
  it("is computed from the deadline and the completed flag", () => {
    expect(reminderStatus(r("a", "2026-10-26"), today)).toBe("overdue");
    expect(reminderStatus(r("a", "2026-10-27"), today)).toBe("upcoming");
    expect(reminderStatus(r("a", "2026-10-20", { completed: true }), today)).toBe("completed");
  });
});

describe("three nearest active reminders (DSH-R1, DSH-R2)", () => {
  it("shows overdue ones first, then upcoming by deadline, skipping completed", () => {
    const list = [
      r("late", "2026-11-20"),
      r("soon", "2026-10-28"),
      r("old", "2026-10-26"),
      r("done", "2026-10-25", { completed: true }),
      r("today", "2026-10-27"),
    ];
    expect(nearestActive(list, today).map((item) => item.id)).toEqual(["old", "today", "soon"]);
  });
  it("returns fewer than three when there are fewer", () => {
    expect(nearestActive([r("a", "2026-10-28")], today)).toHaveLength(1);
    expect(nearestActive([], today)).toHaveLength(0);
  });
  it("counts active reminders", () => {
    expect(countActive([r("a", "2026-10-28"), r("b", "2026-10-28", { completed: true })])).toBe(1);
  });
});

describe("grouping and filtering (DSH-R3)", () => {
  const list = [
    r("o1", "2026-10-20", { type: "quiz", subjectId: "s1", title: "Quiz: DBMS" }),
    r("u1", "2026-10-30", { type: "exam", subjectId: null, title: "Final exam" }),
    r("c1", "2026-10-10", { completed: true, subjectId: "s2" }),
    r("c2", "2026-10-15", { completed: true }),
  ];
  it("groups into Overdue, Upcoming and Completed", () => {
    const groups = groupReminders(list, today);
    expect(groups.overdue.map((item) => item.id)).toEqual(["o1"]);
    expect(groups.upcoming.map((item) => item.id)).toEqual(["u1"]);
    expect(groups.completed.map((item) => item.id)).toEqual(["c2", "c1"]);
  });
  it("filters by type, subject, Other and search", () => {
    expect(
      filterReminders(list, { subject: "all", type: "quiz", search: "" }).map((i) => i.id),
    ).toEqual(["o1"]);
    expect(
      filterReminders(list, { subject: "s2", type: "all", search: "" }).map((i) => i.id),
    ).toEqual(["c1"]);
    expect(
      filterReminders(list, { subject: "other", type: "all", search: "" }).map((i) => i.id),
    ).toEqual(["u1", "c2"]);
    expect(
      filterReminders(list, { subject: "all", type: "all", search: "  DBMS " }).map((i) => i.id),
    ).toEqual(["o1"]);
  });
});
