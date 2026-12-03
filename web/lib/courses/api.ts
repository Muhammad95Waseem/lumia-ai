import { api } from "@/lib/api";
import type { components } from "@/lib/api-types";
import type { ActivityView, CourseProgress, JobStatus, QuizResult } from "./types";

type SubmitCourseQuizRequest = components["schemas"]["SubmitCourseQuizRequest"];
type CompleteActivityRequest = components["schemas"]["CompleteActivityRequest"];

export function openActivity(
  courseId: string,
  activityId: string,
  signal?: AbortSignal,
): Promise<ActivityView> {
  return api<ActivityView>(`/v1/courses/${courseId}/activities/${activityId}/open`, {
    method: "POST",
    ...(signal ? { signal } : {}),
  });
}

export function completeActivity(
  courseId: string,
  activityId: string,
  attemptId: string | null,
  idempotencyKey: string,
): Promise<CourseProgress> {
  const body: CompleteActivityRequest = attemptId === null ? {} : { attempt_id: attemptId };
  return api<CourseProgress>(`/v1/courses/${courseId}/activities/${activityId}/complete`, {
    method: "POST",
    body,
    idempotencyKey,
  });
}

export function submitCourseQuiz(
  courseId: string,
  activityId: string,
  answers: SubmitCourseQuizRequest["answers"],
  idempotencyKey: string,
): Promise<QuizResult> {
  const body: SubmitCourseQuizRequest = { answers };
  return api<QuizResult>(`/v1/courses/${courseId}/quiz/${activityId}/submit`, {
    method: "POST",
    body,
    idempotencyKey,
  });
}

export function deleteCourse(courseId: string): Promise<void> {
  return api<void>(`/v1/courses/${courseId}`, { method: "DELETE" });
}

export function getJob(jobId: string, signal?: AbortSignal): Promise<JobStatus> {
  return api<JobStatus>(`/v1/jobs/${jobId}`, { ...(signal ? { signal } : {}) });
}
