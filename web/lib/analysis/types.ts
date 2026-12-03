import type { components } from "@/lib/api-types";

export type InsightFeedback = NonNullable<components["schemas"]["TutorInsight"]["feedback"]>;

// Shapes of radar_snapshots, tutor_insights and daily_activity (Agent 3 JSON SHAPES). This is the one place to change.
export const DIMENSIONS = ["theory", "logic", "languages", "accuracy", "speed"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export type EvidenceCount = {
  have: number;
  need: number;
  unit: string;
  byLanguage: Record<string, number> | null; // languages only
  conceptsHave: number | null; // theory only
  conceptsNeed: number | null;
};

export type RadarSnapshot = {
  id: string;
  takenAt: string;
  scores: Record<Dimension, number | null>; // null = below the minimum evidence
  evidence: Record<Dimension, EvidenceCount | null>;
};

export const INSIGHT_ACTIONS = [
  "practice_topic",
  "continue_course",
  "review_concept",
  "take_quiz",
] as const;
export type InsightAction = (typeof INSIGHT_ACTIONS)[number];

export type InsightRow = {
  id: string;
  localDate: string; // the user's local date, never converted again
  text: string;
  action: InsightAction | null;
  evidenceRef: Record<string, unknown> | null;
  feedback: InsightFeedback | null;
};

export type DayCounts = { readings: number; quizzes: number; tasks: number; firstPasses: number };

export type ActivityDay = {
  localDate: string;
  points: number;
  level: 0 | 1 | 2 | 3 | 4;
  counts: DayCounts;
};
