import type { components } from "@/lib/api-types";

type Schemas = components["schemas"];

export type ActivityView = Schemas["ActivityView"];
export type CourseProgress = Schemas["CourseProgress"];
export type JobStatus = Schemas["JobStatus"];
export type QuizResult = Schemas["QuizResult"];
export type SubmitResult = Schemas["SubmitResult"];

export type ActivityType = ActivityView["type"];
export type GenerationState = "queued" | "generating" | "ready" | "failed";
export type ProgressStatus = CourseProgress["status"];
export type ContentState = "pending" | "ready";

// The shapes of the rows read through RLS live in this file only (Agent 3 JSON_SHAPES).
export type CourseRow = {
  id: string;
  title: string;
  description: string;
  generationState: GenerationState;
  jobId: string | null;
  requiredCount: number;
  percentComplete: number; // server value, never computed here
  modulesTotal: number | null;
  modulesReady: number | null;
  errorCode: string | null;
  createdAt: string;
  progressStatus: ProgressStatus;
  currentActivityId: string | null;
  lastOpenedAt: string | null;
  stepsDone: number; // count of completed required activities
  topic: string; // chat_resources.summary.topic, falls back to the title
};

export type OutlineActivity = {
  id: string;
  moduleId: string;
  position: number;
  type: ActivityType;
  title: string;
  required: boolean;
  contentState: ContentState;
  passThreshold: number | null; // quiz only: fraction 0-1; null = submit only
};

export type OutlineModule = {
  id: string;
  position: number;
  title: string;
  activities: OutlineActivity[];
};

export type CourseOutline = {
  id: string;
  title: string;
  objectives: string[];
  generationState: GenerationState;
  jobId: string | null;
  percentComplete: number;
  requiredCount: number;
  currentActivityId: string | null;
  completedIds: string[];
  modules: OutlineModule[];
};

export type ActivityStatus = "completed" | "current" | "available" | "locked" | "pending";
