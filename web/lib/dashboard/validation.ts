import { diffDays, parseDmy } from "./dates";
import { LIMITS } from "./subjects";
import type { ReminderType } from "./types";

export type ReminderForm = {
  type: ReminderType;
  assigned: string; // DD/MM/YYYY as typed
  deadline: string;
  subject: string; // "" = not chosen, "other", or a subject id
  title: string;
};

export type ReminderErrors = {
  assigned: string | null;
  deadline: string | null;
  subject: string | null;
  title: string | null;
  valid: boolean;
};

/** DSH-M1: required fields, real calendar dates, deadline not earlier than the assigned date, non-empty title. */
export function validateReminder(form: ReminderForm): ReminderErrors {
  const assignedIso = parseDmy(form.assigned);
  const deadlineIso = parseDmy(form.deadline);
  const errors: ReminderErrors = {
    assigned: null,
    deadline: null,
    subject: null,
    title: null,
    valid: true,
  };
  if (form.assigned.trim() === "") errors.assigned = "Enter the assigned date.";
  else if (assignedIso === null) errors.assigned = "Use a real date in DD/MM/YYYY format.";
  if (form.deadline.trim() === "") errors.deadline = "Enter the deadline.";
  else if (deadlineIso === null) errors.deadline = "Use a real date in DD/MM/YYYY format.";
  else if (assignedIso !== null && diffDays(assignedIso, deadlineIso) < 0) {
    errors.deadline = "Deadline cannot be earlier than the assigned date.";
  }
  if (form.subject === "") errors.subject = "Choose a subject, or Other.";
  const title = form.title.trim();
  if (title === "") errors.title = "Enter a title.";
  else if (title.length > LIMITS.titleLength)
    errors.title = `Use ${LIMITS.titleLength} characters or fewer.`;
  errors.valid =
    errors.assigned === null &&
    errors.deadline === null &&
    errors.subject === null &&
    errors.title === null;
  return errors;
}

/** Maps the 422 field list of the error envelope (details.fields) to a field -> message record. */
export function fieldErrorsFrom(details: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  const fields = details["fields"];
  if (!Array.isArray(fields)) return result;
  for (const item of fields) {
    if (typeof item !== "object" || item === null) continue;
    const field = (item as Record<string, unknown>)["field"];
    const message = (item as Record<string, unknown>)["message"];
    if (typeof field === "string" && typeof message === "string") result[field] = message;
  }
  return result;
}

export function suggestTitle(type: ReminderType, subjectName: string | null): string {
  const label = type === "quiz" ? "Quiz" : type === "exam" ? "Exam" : "Assignment";
  return subjectName ? `${subjectName} ${label}` : "";
}
