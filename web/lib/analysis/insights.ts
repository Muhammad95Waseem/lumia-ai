import { isUuid } from "@/lib/courses/ids";
import { ROUTES } from "@/lib/routes";
import { INSIGHT_ACTIONS, type InsightAction } from "./types";

export const ACTION_LABELS: Record<InsightAction, string> = {
  practice_topic: "Practice This Topic",
  continue_course: "Continue Course",
  review_concept: "Review Concept",
  take_quiz: "Take a Quiz",
};

export function parseAction(value: string | null): InsightAction | null {
  return (INSIGHT_ACTIONS as readonly string[]).includes(value ?? "")
    ? (value as InsightAction)
    : null;
}

/** Button of an insight (ANL-T1). The server stores the action only when its required field exists. */
export function insightAction(
  action: InsightAction | null,
  evidenceRef: Record<string, unknown> | null,
): { label: string; href: string } | null {
  if (action === null || evidenceRef === null) return null;
  const topicValue = evidenceRef["topic"];
  const courseValue = evidenceRef["course_id"];
  const topic =
    typeof topicValue === "string" && topicValue.trim() !== ""
      ? encodeURIComponent(topicValue.trim())
      : null;
  const courseId = typeof courseValue === "string" && isUuid(courseValue) ? courseValue : null;
  switch (action) {
    case "practice_topic":
      return topic
        ? { label: ACTION_LABELS[action], href: `${ROUTES.chat}?mode=code&topic=${topic}` }
        : null;
    case "take_quiz":
      return topic
        ? { label: ACTION_LABELS[action], href: `${ROUTES.chat}?mode=quiz&topic=${topic}` }
        : null;
    case "review_concept":
      return topic ? { label: ACTION_LABELS[action], href: `${ROUTES.chat}?topic=${topic}` } : null;
    case "continue_course":
      return courseId
        ? { label: ACTION_LABELS[action], href: `${ROUTES.courses}/${courseId}` }
        : null;
  }
}

/** One or two observations separated by a blank line (Agent 3). */
export function splitInsight(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .slice(0, 2);
}

export type RefreshReason = "generated" | "no_new_evidence" | "insufficient_evidence";

export function refreshMessage(reason: RefreshReason): string | null {
  switch (reason) {
    case "generated":
      return null;
    case "no_new_evidence":
      return "No new activity since your last insight, so it stays the same.";
    case "insufficient_evidence":
      return "Do a few more activities to unlock insights.";
  }
}
