import { getNumber, getRecord, getString, type Row } from "@/lib/courses/rows";
import {
  addDays,
  daysInMonth,
  monthLabel,
  parseIso,
  shiftMonth,
  toIso,
} from "@/lib/dashboard/dates";
import type { ActivityDay, DayCounts } from "./types";

// daily_activity.breakdown holds POINTS per event type (Agent 3). Counts are points divided by the event weight (ANL-H2).
const WEIGHTS = {
  reading_completed: 1,
  quiz_submitted: 2,
  coding_submitted: 2,
  coding_first_pass: 1,
} as const;

export function countsFromBreakdown(breakdown: Row | null): DayCounts {
  const count = (key: keyof typeof WEIGHTS): number => {
    const points = breakdown ? getNumber(breakdown, key) : null;
    return points === null ? 0 : Math.round(points / WEIGHTS[key]);
  };
  return {
    readings: count("reading_completed"),
    quizzes: count("quiz_submitted"),
    tasks: count("coding_submitted"),
    firstPasses: count("coding_first_pass"),
  };
}

/** Qualifying activities of the day: submissions and readings. The first-pass bonus is not a separate activity. */
export function totalActivities(counts: DayCounts): number {
  return counts.readings + counts.quizzes + counts.tasks;
}

export function breakdownLines(counts: DayCounts): { label: string; count: number }[] {
  return [
    { label: "Programming tasks submitted", count: counts.tasks },
    { label: "Quizzes submitted", count: counts.quizzes },
    { label: "Course readings completed", count: counts.readings },
    { label: "Coding tasks passed first time", count: counts.firstPasses },
  ].filter((line) => line.count > 0);
}

export function parseDay(row: Row): ActivityDay | null {
  const localDate = getString(row, "local_date");
  const points = getNumber(row, "points");
  const level = getNumber(row, "level");
  if (localDate === null || points === null || level === null || ![0, 1, 2, 3, 4].includes(level))
    return null;
  return {
    localDate,
    points,
    level: level as ActivityDay["level"],
    counts: countsFromBreakdown(getRecord(row, "breakdown")),
  };
}

export function monthBounds(y: number, m: number): { first: string; last: string } {
  return { first: toIso({ y, m, d: 1 }), last: toIso({ y, m, d: daysInMonth(y, m) }) };
}

export const monthValue = (y: number, m: number): string => `${y}-${String(m).padStart(2, "0")}`;

export function parseMonth(value: string | undefined): { y: number; m: number } | null {
  const match = value ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value) : null;
  return match ? { y: Number(match[1]), m: Number(match[2]) } : null;
}

/** ANL-H1: months from the first activity up to the current month; anything else falls back to the current month. */
export function resolveMonth(
  requested: string | undefined,
  today: string,
  earliestDate: string | null,
): { y: number; m: number } {
  const now = parseIso(today);
  const current = now ? { y: now.y, m: now.m } : { y: 1970, m: 1 };
  const parsed = parseMonth(requested);
  if (!parsed) return current;
  const first = earliestDate ? parseIso(earliestDate) : null;
  const earliest = first ? { y: first.y, m: first.m } : current;
  const index = (v: { y: number; m: number }): number => v.y * 12 + v.m;
  return index(parsed) >= index(earliest) && index(parsed) <= index(current) ? parsed : current;
}

export function monthOptions(
  today: string,
  earliestDate: string | null,
): { value: string; label: string }[] {
  const now = parseIso(today);
  if (!now) return [];
  const first = earliestDate ? parseIso(earliestDate) : null;
  const start =
    first && first.y * 12 + first.m <= now.y * 12 + now.m
      ? { y: first.y, m: first.m }
      : { y: now.y, m: now.m };
  const total = (now.y - start.y) * 12 + (now.m - start.m);
  const options: { value: string; label: string }[] = [];
  for (let offset = 0; offset <= total; offset += 1) {
    const month = shiftMonth(now.y, now.m, -offset);
    options.push({ value: monthValue(month.y, month.m), label: monthLabel(month.y, month.m) });
  }
  return options;
}

export function isFuture(iso: string, today: string): boolean {
  return iso > today;
}

export function dayAriaLabel(longDateText: string, level: number, activities: number): string {
  return `${longDateText}, level ${level}, ${activities} ${activities === 1 ? "activity" : "activities"}`;
}

export function previousDay(iso: string): string {
  return addDays(iso, -1);
}
