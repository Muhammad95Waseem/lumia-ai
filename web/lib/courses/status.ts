import type { ActivityType, CourseRow } from "./types";

export type LibraryStatus = "not_started" | "in_progress" | "completed" | "generating" | "failed";

/** Library status (Agent 3): generating and failed come from generation_state, otherwise course_progress.status. */
export function libraryStatus(
  course: Pick<CourseRow, "generationState" | "progressStatus">,
): LibraryStatus {
  if (course.generationState === "queued" || course.generationState === "generating")
    return "generating";
  if (course.generationState === "failed") return "failed";
  return course.progressStatus;
}

const STATUS_LABELS: Record<LibraryStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
  generating: "Generating",
  failed: "Failed",
};

export function statusLabel(status: LibraryStatus): string {
  return STATUS_LABELS[status];
}

/** Primary button of a course card (PRD 6.6.2, W-13); null when nothing can be opened yet. */
export function primaryAction(course: CourseRow): string | null {
  switch (libraryStatus(course)) {
    case "not_started":
      return "Start";
    case "in_progress":
      return "Continue";
    case "completed":
      return "Review";
    case "generating":
      if ((course.modulesReady ?? 0) < 1) return null;
      return course.progressStatus === "not_started" ? "Start Module 1" : "Continue";
    case "failed":
      return null;
  }
}

/** Most recently opened first; never-opened courses by creation date (PRD 6.6.2). */
export function sortCourses(courses: CourseRow[]): CourseRow[] {
  return [...courses].sort((a, b) => {
    const aKey = a.lastOpenedAt ?? "";
    const bKey = b.lastOpenedAt ?? "";
    if (aKey !== bKey) return aKey < bKey ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });
}

const GENERATION_ERRORS: Record<string, string> = {
  ai_busy: "The AI service was busy. Try again in a minute.",
  ai_unavailable: "The AI service isn't reachable right now. Try again later.",
  ai_invalid_output: "The AI returned content that didn't pass our checks.",
  sandbox_busy: "Code execution was busy while checking the coding tasks.",
  sandbox_unavailable: "Code execution isn't available right now.",
  sandbox_error: "Checking the coding tasks failed.",
};

export function generationErrorMessage(code: string | null): string {
  return (code !== null ? GENERATION_ERRORS[code] : undefined) ?? "Generation didn't finish.";
}

export type JobStage = "queued" | "outline" | "modules" | "activities" | "finishing";

const STAGE_LABELS: Record<JobStage, string> = {
  queued: "Queued",
  outline: "Writing the outline",
  modules: "Writing modules",
  activities: "Checking activities",
  finishing: "Finishing up",
};

export function stageLabel(stage: JobStage | null | undefined): string {
  return stage ? STAGE_LABELS[stage] : "Preparing";
}

export function generatingLabel(ready: number | null, total: number | null): string {
  return total !== null && total > 0 ? `Generating (${ready ?? 0}/${total} modules)` : "Generating";
}

export function isTerminalJob(status: string): boolean {
  return status === "done" || status === "failed" || status === "dead";
}

/** CRS-8: Next for readings, Continue for activities with their own controls. */
export function progressionLabel(type: ActivityType): "Next" | "Continue" {
  return type === "reading" ? "Next" : "Continue";
}

export function gateMessage(type: ActivityType, passThreshold: number | null): string {
  if (type === "reading") return "Keep reading to continue";
  if (type === "coding") return "Pass all tests to continue";
  if (passThreshold === null) return "Submit the quiz to continue";
  return `Score at least ${Math.round(passThreshold * 100)}% to continue`;
}

/** Whether a quiz result meets the course threshold. The server still verifies before completing. */
export function quizPassed(percent: number, passThreshold: number | null): boolean {
  if (passThreshold === null) return true;
  return percent + 1e-9 >= passThreshold * 100;
}

export function stepLabel(position: number, total: number, percent: number): string {
  return `Step ${position} of ${total} · ${percent}%`;
}

export function typeLabel(type: ActivityType): string {
  return type === "reading" ? "Reading" : type === "coding" ? "Coding Task" : "Quiz";
}
