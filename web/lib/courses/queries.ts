// Server-side reads through RLS with explicit column lists (TD §6.4). Percent values are read, never computed.
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import {
  getNumber,
  getString,
  getStringArray,
  getRecord,
  getBoolean,
  oneOf,
  rowsOf,
  throwIfError,
} from "./rows";
import { sortCourses } from "./status";
import type {
  CourseOutline,
  CourseRow,
  GenerationState,
  OutlineActivity,
  OutlineModule,
  ProgressStatus,
} from "./types";

type Db = Awaited<ReturnType<typeof createClient>>;

const GENERATION_STATES = [
  "queued",
  "generating",
  "ready",
  "failed",
] as const satisfies readonly GenerationState[];
const PROGRESS_STATUSES = [
  "not_started",
  "in_progress",
  "completed",
] as const satisfies readonly ProgressStatus[];

export async function getCourseLibrary(db: Db): Promise<CourseRow[]> {
  const [courses, progress, activities, completions, resources] = await Promise.all([
    db
      .from("courses")
      .select(
        "id,title,description,generation_state,job_id,required_count,percent_complete,modules_total,modules_ready,error_code,created_at",
      ),
    db.from("course_progress").select("course_id,status,current_activity_id,last_opened_at"),
    db.from("course_activities").select("id,course_id").eq("required", true),
    db.from("activity_completions").select("activity_id"),
    db.from("chat_resources").select("ref_id,summary").eq("kind", "course"),
  ]);
  throwIfError(courses.error, "your courses");
  throwIfError(progress.error, "your course progress");
  throwIfError(activities.error, "your course steps");
  throwIfError(completions.error, "your course progress");

  const progressByCourse = new Map(
    rowsOf(progress.data).map((row) => [getString(row, "course_id"), row]),
  );
  const done = new Set(rowsOf(completions.data).map((row) => getString(row, "activity_id")));
  const requiredDone = new Map<string, number>();
  for (const row of rowsOf(activities.data)) {
    const courseId = getString(row, "course_id");
    const id = getString(row, "id");
    if (courseId !== null && id !== null && done.has(id)) {
      requiredDone.set(courseId, (requiredDone.get(courseId) ?? 0) + 1);
    }
  }
  // The topic is only used for the "Try again in Chat" link; a failed read falls back to the title.
  const topics = new Map<string, string>();
  if (!resources.error) {
    for (const row of rowsOf(resources.data)) {
      const refId = getString(row, "ref_id");
      const topic = getRecord(row, "summary");
      const text = topic ? getString(topic, "topic") : null;
      if (refId !== null && text !== null) topics.set(refId, text);
    }
  }

  const result: CourseRow[] = [];
  for (const row of rowsOf(courses.data)) {
    const id = getString(row, "id");
    const title = getString(row, "title");
    const generationState = oneOf(getString(row, "generation_state"), GENERATION_STATES);
    const createdAt = getString(row, "created_at");
    if (id === null || title === null || generationState === null || createdAt === null) continue;
    const progressRow = progressByCourse.get(id);
    result.push({
      id,
      title,
      description: getString(row, "description") ?? "",
      generationState,
      jobId: getString(row, "job_id"),
      requiredCount: getNumber(row, "required_count") ?? 0,
      percentComplete: getNumber(row, "percent_complete") ?? 0,
      modulesTotal: getNumber(row, "modules_total"),
      modulesReady: getNumber(row, "modules_ready"),
      errorCode: getString(row, "error_code"),
      createdAt,
      progressStatus:
        (progressRow && oneOf(getString(progressRow, "status"), PROGRESS_STATUSES)) ||
        "not_started",
      currentActivityId: progressRow ? getString(progressRow, "current_activity_id") : null,
      lastOpenedAt: progressRow ? getString(progressRow, "last_opened_at") : null,
      stepsDone: requiredDone.get(id) ?? 0,
      topic: topics.get(id) ?? title,
    });
  }
  return sortCourses(result);
}

/** One read per request even when several boxes need the same list. */
export const loadCourseLibrary = cache(async (): Promise<CourseRow[]> =>
  getCourseLibrary(await createClient()),
);

const ACTIVITY_TYPES = ["reading", "coding", "quiz"] as const;

/** The outline never reads activity content, so locked activities reveal only titles and types (CRS-12). */
export async function getCourseOutline(courseId: string): Promise<CourseOutline | null> {
  const db = await createClient();
  const [course, modules, activities, completions, progress] = await Promise.all([
    db
      .from("courses")
      .select("id,title,objectives,generation_state,job_id,percent_complete,required_count")
      .eq("id", courseId)
      .maybeSingle(),
    db
      .from("course_modules")
      .select("id,position,title")
      .eq("course_id", courseId)
      .order("position"),
    db
      .from("course_activities")
      .select("id,module_id,position,type,title,required,content_state,config")
      .eq("course_id", courseId)
      .order("position"),
    db.from("activity_completions").select("activity_id"),
    db
      .from("course_progress")
      .select("current_activity_id")
      .eq("course_id", courseId)
      .maybeSingle(),
  ]);
  throwIfError(course.error, "this course");
  throwIfError(modules.error, "this course");
  throwIfError(activities.error, "this course");
  throwIfError(completions.error, "this course");
  throwIfError(progress.error, "this course");
  const courseRow = course.data as unknown;
  if (courseRow === null || typeof courseRow !== "object") return null;
  const head = courseRow as Record<string, unknown>;
  const id = getString(head, "id");
  const title = getString(head, "title");
  const generationState = oneOf(getString(head, "generation_state"), GENERATION_STATES);
  if (id === null || title === null || generationState === null) return null;

  const byModule = new Map<string, OutlineActivity[]>();
  const ownIds = new Set<string>();
  for (const row of rowsOf(activities.data)) {
    const activityId = getString(row, "id");
    const moduleId = getString(row, "module_id");
    const position = getNumber(row, "position");
    const type = oneOf(getString(row, "type"), ACTIVITY_TYPES);
    const activityTitle = getString(row, "title");
    if (
      activityId === null ||
      moduleId === null ||
      position === null ||
      type === null ||
      activityTitle === null
    )
      continue;
    const config = getRecord(row, "config");
    const threshold = config ? getNumber(config, "pass_threshold") : null;
    ownIds.add(activityId);
    const list = byModule.get(moduleId) ?? [];
    list.push({
      id: activityId,
      moduleId,
      position,
      type,
      title: activityTitle,
      required: getBoolean(row, "required") ?? true,
      contentState: getString(row, "content_state") === "pending" ? "pending" : "ready",
      passThreshold: type === "quiz" ? threshold : null,
    });
    byModule.set(moduleId, list);
  }

  const moduleList: OutlineModule[] = [];
  for (const row of rowsOf(modules.data)) {
    const moduleId = getString(row, "id");
    const position = getNumber(row, "position");
    const moduleTitle = getString(row, "title");
    if (moduleId === null || position === null || moduleTitle === null) continue;
    moduleList.push({
      id: moduleId,
      position,
      title: moduleTitle,
      activities: byModule.get(moduleId) ?? [],
    });
  }

  const progressRow = progress.data as unknown;
  const current =
    progressRow !== null && typeof progressRow === "object"
      ? getString(progressRow as Record<string, unknown>, "current_activity_id")
      : null;

  return {
    id,
    title,
    objectives: getStringArray(head, "objectives"),
    generationState,
    jobId: getString(head, "job_id"),
    percentComplete: getNumber(head, "percent_complete") ?? 0,
    requiredCount: getNumber(head, "required_count") ?? 0,
    currentActivityId: current,
    completedIds: rowsOf(completions.data)
      .map((row) => getString(row, "activity_id"))
      .filter((value): value is string => value !== null && ownIds.has(value)),
    modules: moduleList,
  };
}
