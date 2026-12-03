// Server-side reads through RLS with explicit column lists. learning_events is never read from the browser (START_HERE §2.2).
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getBoolean, getNumeric, getString, oneOf, rowsOf, throwIfError } from "@/lib/courses/rows";
import { sortSubjects } from "./subjects";
import type {
  Evidence,
  MatchingState,
  Reminder,
  ReminderType,
  Subject,
  Topic,
  TopicStatus,
} from "./types";

const REMINDER_TYPES = ["assignment", "quiz", "exam"] as const satisfies readonly ReminderType[];
const TOPIC_STATUSES = [
  "not_started",
  "learning",
  "understood",
] as const satisfies readonly TopicStatus[];

export const loadReminders = cache(async (): Promise<Reminder[]> => {
  const db = await createClient();
  const { data, error } = await db
    .from("reminders")
    .select("id,type,title,assigned_date,deadline,subject_id,completed")
    .order("deadline", { ascending: true });
  throwIfError(error, "your reminders");
  const result: Reminder[] = [];
  for (const row of rowsOf(data)) {
    const id = getString(row, "id");
    const type = oneOf(getString(row, "type"), REMINDER_TYPES);
    const title = getString(row, "title");
    const assignedDate = getString(row, "assigned_date");
    const deadline = getString(row, "deadline");
    if (
      id === null ||
      type === null ||
      title === null ||
      assignedDate === null ||
      deadline === null
    )
      continue;
    result.push({
      id,
      type,
      title,
      assignedDate,
      deadline,
      subjectId: getString(row, "subject_id"),
      completed: getBoolean(row, "completed") ?? false,
    });
  }
  return result;
});

export const loadSubjects = cache(async (): Promise<Subject[]> => {
  const db = await createClient();
  const [subjects, topics] = await Promise.all([
    db.from("subjects").select("id,name,created_at,updated_at"),
    db.from("subject_topics").select("id,subject_id,name,status").order("name"),
  ]);
  throwIfError(subjects.error, "your subjects");
  throwIfError(topics.error, "your topics");
  const byStatus = new Map<string, Topic[]>();
  for (const row of rowsOf(topics.data)) {
    const id = getString(row, "id");
    const subjectId = getString(row, "subject_id");
    const name = getString(row, "name");
    const status = oneOf(getString(row, "status"), TOPIC_STATUSES);
    if (id === null || subjectId === null || name === null || status === null) continue;
    const list = byStatus.get(subjectId) ?? [];
    list.push({ id, subjectId, name, status });
    byStatus.set(subjectId, list);
  }
  const result: Subject[] = [];
  for (const row of rowsOf(subjects.data)) {
    const id = getString(row, "id");
    const name = getString(row, "name");
    const createdAt = getString(row, "created_at");
    const updatedAt = getString(row, "updated_at");
    if (id === null || name === null || createdAt === null || updatedAt === null) continue;
    result.push({ id, name, createdAt, updatedAt, topics: byStatus.get(id) ?? [] });
  }
  return sortSubjects(result);
});

/**
 * Evidence rows for the "Why?" panel (DSH-T5). The extra columns come from Agent 2 (SD8) and are UNVERIFIED until
 * DATABASE.md confirms them; a failure here only disables the panel and never breaks the Subjects box.
 */
export const loadEvidence = cache(async (): Promise<Evidence[] | null> => {
  const db = await createClient();
  const { data, error } = await db
    .from("topic_evidence")
    .select("topic_id,weight,confidence,basis,level,title,occurred_at,assessment_pct")
    .order("occurred_at", { ascending: false })
    .limit(600);
  if (error) return null;
  const result: Evidence[] = [];
  for (const row of rowsOf(data)) {
    const topicId = getString(row, "topic_id");
    const weight = getNumeric(row, "weight");
    const confidence = getNumeric(row, "confidence");
    if (topicId === null || weight === null || confidence === null) continue;
    result.push({
      topicId,
      weight,
      confidence,
      basis: getString(row, "basis") ?? "",
      level: getString(row, "level"),
      title: getString(row, "title"),
      occurredAt: getString(row, "occurred_at"),
      assessmentPct: getNumeric(row, "assessment_pct"),
    });
  }
  return result;
});

/** Pending and dead-lettered match jobs (DSH-T4). Cannot be tied to one topic, so the indicator is shown for all. */
export const loadMatchingState = cache(async (): Promise<MatchingState> => {
  const db = await createClient();
  const { data, error } = await db
    .from("topic_match_jobs")
    .select("status")
    .in("status", ["queued", "running", "failed", "dead"]);
  if (error) return { pending: 0, dead: 0 };
  let pending = 0;
  let dead = 0;
  for (const row of rowsOf(data)) {
    const status = getString(row, "status");
    if (status === "dead") dead += 1;
    else pending += 1;
  }
  return { pending, dead };
});
