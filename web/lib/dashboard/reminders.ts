import { diffDays } from "./dates";
import type { Reminder, ReminderFilters, ReminderStatus } from "./types";

/** DSH-R4: computed, never stored. Overdue means deadline before today in the user time zone and not completed. */
export function reminderStatus(reminder: Reminder, today: string): ReminderStatus {
  if (reminder.completed) return "completed";
  return diffDays(today, reminder.deadline) < 0 ? "overdue" : "upcoming";
}

function byDeadline(a: Reminder, b: Reminder): number {
  if (a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
  return a.title.localeCompare(b.title);
}

/** DSH-R1: the three nearest active reminders; overdue ones first, then upcoming by deadline. */
export function nearestActive(reminders: Reminder[], today: string, limit = 3): Reminder[] {
  const active = reminders.filter((reminder) => !reminder.completed);
  const overdue = active
    .filter((reminder) => reminderStatus(reminder, today) === "overdue")
    .sort(byDeadline);
  const upcoming = active
    .filter((reminder) => reminderStatus(reminder, today) === "upcoming")
    .sort(byDeadline);
  return [...overdue, ...upcoming].slice(0, limit);
}

export const OTHER_SUBJECT = "other";

export function filterReminders(reminders: Reminder[], filters: ReminderFilters): Reminder[] {
  const needle = filters.search.trim().toLowerCase();
  return reminders.filter((reminder) => {
    if (filters.type !== "all" && reminder.type !== filters.type) return false;
    if (filters.subject === OTHER_SUBJECT && reminder.subjectId !== null) return false;
    if (
      filters.subject !== "all" &&
      filters.subject !== OTHER_SUBJECT &&
      reminder.subjectId !== filters.subject
    )
      return false;
    return needle === "" || reminder.title.toLowerCase().includes(needle);
  });
}

export type ReminderGroups = { overdue: Reminder[]; upcoming: Reminder[]; completed: Reminder[] };

/** DSH-R3: grouped Overdue / Upcoming / Completed. Completed ones show the latest deadline first. */
export function groupReminders(reminders: Reminder[], today: string): ReminderGroups {
  const groups: ReminderGroups = { overdue: [], upcoming: [], completed: [] };
  for (const reminder of reminders) groups[reminderStatus(reminder, today)].push(reminder);
  groups.overdue.sort(byDeadline);
  groups.upcoming.sort(byDeadline);
  groups.completed.sort((a, b) => byDeadline(b, a));
  return groups;
}

export function countActive(reminders: Reminder[]): number {
  return reminders.filter((reminder) => !reminder.completed).length;
}
