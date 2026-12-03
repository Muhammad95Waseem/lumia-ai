import { addDays, daysInMonth, longDate, parseIso, toIso, weekdayIndex } from "./dates";
import { reminderStatus } from "./reminders";
import type { Reminder } from "./types";

export type GridCell = { iso: string; day: number; inMonth: boolean };

/** Monday-first weeks covering the month (DSH-K1). */
export function monthGrid(y: number, m: number): GridCell[][] {
  const first = toIso({ y, m, d: 1 });
  const total = daysInMonth(y, m);
  const lead = weekdayIndex(first);
  const cellCount = Math.ceil((lead + total) / 7) * 7;
  const weeks: GridCell[][] = [];
  for (let index = 0; index < cellCount; index += 7) {
    const week: GridCell[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const iso = addDays(first, index + offset - lead);
      const parsed = parseIso(iso);
      week.push({ iso, day: parsed?.d ?? 0, inMonth: parsed?.m === m && parsed.y === y });
    }
    weeks.push(week);
  }
  return weeks;
}

export type DayEntry = { deadlines: Reminder[]; starts: Reminder[] };

/** DSH-K2: a reminder appears on its deadline and, when different, on its assigned date. */
export function entriesByDate(reminders: Reminder[]): Map<string, DayEntry> {
  const map = new Map<string, DayEntry>();
  const entry = (iso: string): DayEntry => {
    const existing = map.get(iso);
    if (existing) return existing;
    const created: DayEntry = { deadlines: [], starts: [] };
    map.set(iso, created);
    return created;
  };
  for (const reminder of reminders) {
    entry(reminder.deadline).deadlines.push(reminder);
    if (reminder.assignedDate !== reminder.deadline)
      entry(reminder.assignedDate).starts.push(reminder);
  }
  return map;
}

export function dayReminders(entry: DayEntry | undefined): Reminder[] {
  return entry ? [...entry.deadlines, ...entry.starts] : [];
}

export function hasOverdue(entry: DayEntry | undefined, today: string): boolean {
  return entry
    ? entry.deadlines.some((reminder) => reminderStatus(reminder, today) === "overdue")
    : false;
}

/** DSH-K5: "28 October 2026, 2 reminders". */
export function dayLabel(iso: string, count: number): string {
  const noun = count === 1 ? "reminder" : "reminders";
  return count === 0 ? `${longDate(iso)}, no reminders` : `${longDate(iso)}, ${count} ${noun}`;
}

/** Arrow-key movement between day cells: left/right one day, up/down one week. */
export function moveFocus(iso: string, key: string): string | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(iso, -1);
    case "ArrowRight":
      return addDays(iso, 1);
    case "ArrowUp":
      return addDays(iso, -7);
    case "ArrowDown":
      return addDays(iso, 7);
    default:
      return null;
  }
}
