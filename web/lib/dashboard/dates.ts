// Pure calendar-date helpers. Reminder dates and local_date values are plain YYYY-MM-DD strings and are never
// converted between time zones (Agent 7 trap 6). Only "today" depends on the user time zone.
export type Ymd = { y: number; m: number; d: number }; // m is 1-12

const WEEKDAYS_FULL = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseIso(iso: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function toIso({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function toUtcMs(iso: string): number {
  const parsed = parseIso(iso);
  if (!parsed) throw new Error(`Invalid date: ${iso}`);
  return Date.UTC(parsed.y, parsed.m - 1, parsed.d);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(toUtcMs(iso) + days * 86_400_000);
  return toIso({ y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() });
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / 86_400_000);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(iso: string): number {
  return (new Date(toUtcMs(iso)).getUTCDay() + 6) % 7;
}

/** Today's date in the user's time zone as YYYY-MM-DD. Falls back to UTC for an unknown zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? "";
    return `${pick("year")}-${pick("month")}-${pick("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function formatDmy(iso: string): string {
  const parsed = parseIso(iso);
  return parsed
    ? `${String(parsed.d).padStart(2, "0")}/${String(parsed.m).padStart(2, "0")}/${parsed.y}`
    : "";
}

/** Strict DD/MM/YYYY (1-2 digit day and month) to YYYY-MM-DD; null when it is not a real calendar date. */
export function parseDmy(text: string): string | null {
  const match = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(text);
  if (!match) return null;
  const ymd: Ymd = { y: Number(match[3]), m: Number(match[2]), d: Number(match[1]) };
  const iso = toIso(ymd);
  return parseIso(iso) ? iso : null;
}

export function monthLabel(y: number, m: number): string {
  return `${MONTHS[m - 1] ?? ""} ${y}`;
}

export function longDate(iso: string): string {
  const parsed = parseIso(iso);
  return parsed ? `${parsed.d} ${MONTHS[parsed.m - 1] ?? ""} ${parsed.y}` : "";
}

export function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const index = y * 12 + (m - 1) + delta;
  return { y: Math.floor(index / 12), m: (index % 12) + 1 };
}

/** UX-13 / DSH-R1: Today, Tomorrow, a weekday within the next 6 days, otherwise DD/MM/YYYY. */
export function relativeDue(deadline: string, today: string): string {
  const diff = diffDays(today, deadline);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff >= 2 && diff <= 6) return WEEKDAYS_SHORT[weekdayIndex(deadline)] ?? formatDmy(deadline);
  return formatDmy(deadline);
}

/** "today", "yesterday" or DD/MM/YYYY, for "Updated ..." captions on a local_date. */
export function relativeUpdated(localDate: string, today: string): string {
  const diff = diffDays(localDate, today);
  if (diff === 0) return "today";
  if (diff === 1) return "yesterday";
  return formatDmy(localDate);
}

/** "Tuesday, 17 November" for the Dashboard greeting. */
export function dateHeading(iso: string): string {
  const parsed = parseIso(iso);
  if (!parsed) return "";
  return `${WEEKDAYS_FULL[weekdayIndex(iso)] ?? ""}, ${parsed.d} ${MONTHS[parsed.m - 1] ?? ""}`;
}
