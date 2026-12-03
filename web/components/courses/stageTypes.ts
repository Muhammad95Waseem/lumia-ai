import type { ActivityView, OutlineActivity } from "@/lib/courses/types";

export type StageContext = {
  courseId: string;
  activity: OutlineActivity;
  stepText: string;
  percent: number;
};

export type StageProps = { view: ActivityView; ctx: StageContext };
