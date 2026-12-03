import { api } from "@/lib/api";
import type { components } from "@/lib/api-types";

type Schemas = components["schemas"];

// Writes go through the typed client (TD §6.4); callers run router.refresh() after each success.
export function createSubject(
  body: Schemas["SubjectCreate"],
  idempotencyKey: string,
): Promise<Schemas["SubjectView"]> {
  return api<Schemas["SubjectView"]>("/v1/subjects", { method: "POST", body, idempotencyKey });
}
export function renameSubject(id: string, name: string): Promise<Schemas["SubjectView"]> {
  const body: Schemas["SubjectUpdate"] = { name };
  return api<Schemas["SubjectView"]>(`/v1/subjects/${id}`, { method: "PATCH", body });
}
export function deleteSubject(id: string): Promise<void> {
  return api<void>(`/v1/subjects/${id}`, { method: "DELETE" });
}
export function createTopic(
  subjectId: string,
  name: string,
  idempotencyKey: string,
): Promise<Schemas["TopicView"]> {
  const body: Schemas["TopicCreate"] = { name };
  return api<Schemas["TopicView"]>(`/v1/subjects/${subjectId}/topics`, {
    method: "POST",
    body,
    idempotencyKey,
  });
}
export function renameTopic(
  subjectId: string,
  topicId: string,
  name: string,
): Promise<Schemas["TopicView"]> {
  const body: Schemas["TopicUpdate"] = { name };
  return api<Schemas["TopicView"]>(`/v1/subjects/${subjectId}/topics/${topicId}`, {
    method: "PATCH",
    body,
  });
}
export function deleteTopic(subjectId: string, topicId: string): Promise<void> {
  return api<void>(`/v1/subjects/${subjectId}/topics/${topicId}`, { method: "DELETE" });
}
export function createReminder(
  body: Schemas["ReminderCreate"],
  idempotencyKey: string,
): Promise<Schemas["ReminderView"]> {
  return api<Schemas["ReminderView"]>("/v1/reminders", { method: "POST", body, idempotencyKey });
}
export function updateReminder(
  id: string,
  body: Schemas["ReminderUpdate"],
): Promise<Schemas["ReminderView"]> {
  return api<Schemas["ReminderView"]>(`/v1/reminders/${id}`, { method: "PATCH", body });
}
export function deleteReminder(id: string): Promise<void> {
  return api<void>(`/v1/reminders/${id}`, { method: "DELETE" });
}
