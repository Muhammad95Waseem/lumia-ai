import type { Subject, Topic } from "./types";

export const LIMITS = {
  subjects: 20,
  topicsPerSubject: 30,
  nameLength: 100,
  titleLength: 120,
} as const;

/** Trim and compare case-insensitively (DSH-S3). */
export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** DSH-S6: understood topics divided by all topics; no topics gives 0, never a division error. */
export function subjectProgress(topics: Pick<Topic, "status">[]): number {
  if (topics.length === 0) return 0;
  const understood = topics.filter((topic) => topic.status === "understood").length;
  return Math.round((understood / topics.length) * 100);
}

export function understoodCount(topics: Pick<Topic, "status">[]): number {
  return topics.filter((topic) => topic.status === "understood").length;
}

export const TOPIC_STATUS_LABELS: Record<Topic["status"], string> = {
  not_started: "Not Started",
  learning: "Learning",
  understood: "Understood",
};

/** Keeps exactly one empty row at the end so typing in the last field adds the next one (DSH-S3). */
export function withTrailingEmpty(rows: string[]): string[] {
  const trimmed = [...rows];
  while (
    trimmed.length > 1 &&
    trimmed[trimmed.length - 1]?.trim() === "" &&
    trimmed[trimmed.length - 2]?.trim() === ""
  ) {
    trimmed.pop();
  }
  const last = trimmed[trimmed.length - 1];
  if (trimmed.length === 0 || (last !== undefined && last.trim() !== "")) trimmed.push("");
  return trimmed;
}

export type SubjectFormErrors = {
  name: string | null;
  topics: Record<number, string>;
  form: string | null;
  valid: boolean;
};

export function validateSubjectForm(input: {
  name: string;
  topics: string[];
  existingNames: string[];
  subjectCount: number;
}): SubjectFormErrors {
  const errors: SubjectFormErrors = { name: null, topics: {}, form: null, valid: true };
  const name = input.name.trim();
  if (name === "") errors.name = "Enter a subject name.";
  else if (name.length > LIMITS.nameLength)
    errors.name = `Use ${LIMITS.nameLength} characters or fewer.`;
  else if (
    input.existingNames.some((existing) => normalizeName(existing) === normalizeName(name))
  ) {
    errors.name = "You already have a subject with this name.";
  }

  const seen = new Map<string, number>();
  let populated = 0;
  input.topics.forEach((raw, index) => {
    const topic = raw.trim();
    if (topic === "") return;
    populated += 1;
    if (topic.length > LIMITS.nameLength)
      errors.topics[index] = `Use ${LIMITS.nameLength} characters or fewer.`;
    const key = normalizeName(topic);
    if (seen.has(key)) errors.topics[index] = "This topic is already in the list.";
    else seen.set(key, index);
  });
  if (populated > LIMITS.topicsPerSubject)
    errors.form = `A subject can have up to ${LIMITS.topicsPerSubject} topics.`;
  if (input.subjectCount >= LIMITS.subjects)
    errors.form = `You can keep up to ${LIMITS.subjects} subjects. Delete one to add another.`;

  errors.valid =
    errors.name === null && Object.keys(errors.topics).length === 0 && errors.form === null;
  return errors;
}

/** Topic name check for add and rename inside the subject detail. */
export function validateTopicName(
  name: string,
  existing: Pick<Topic, "id" | "name">[],
  ignoreId?: string,
): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "Enter a topic name.";
  if (trimmed.length > LIMITS.nameLength) return `Use ${LIMITS.nameLength} characters or fewer.`;
  if (
    existing.some(
      (topic) => topic.id !== ignoreId && normalizeName(topic.name) === normalizeName(trimmed),
    )
  ) {
    return "This topic is already in the list.";
  }
  return null;
}

/** Most recently updated first (DSH-S1); falls back to creation order. */
export function sortSubjects(subjects: Subject[]): Subject[] {
  return [...subjects].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });
}

export function levelLabel(level: string | null): string {
  if (level === null || level === "") return "Evidence";
  const text = level.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
