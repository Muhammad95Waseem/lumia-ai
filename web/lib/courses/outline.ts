import type { ActivityStatus, OutlineActivity } from "./types";

export type ActivityState = { status: ActivityStatus; blockedBy: string | null };

/**
 * Display status of every activity (CRS-10, CRS-12).
 * ASSUMPTION: an activity is available when every required activity before it is complete (CRS-9, CRS-12).
 * The server's `open` stays the authority and a rejected open shows the locked notice.
 */
export function activityStates(
  activities: OutlineActivity[],
  completedIds: readonly string[],
  currentActivityId: string | null,
): Map<string, ActivityState> {
  const done = new Set(completedIds);
  const ordered = [...activities].sort((a, b) => a.position - b.position);
  const firstOpen = ordered.find((a) => a.required && !done.has(a.id));
  const current = currentActivityId ?? firstOpen?.id ?? null;
  const result = new Map<string, ActivityState>();
  let blocker: OutlineActivity | null = null;

  for (const activity of ordered) {
    if (done.has(activity.id)) {
      result.set(activity.id, { status: "completed", blockedBy: null });
    } else if (activity.contentState === "pending") {
      result.set(activity.id, { status: "pending", blockedBy: null });
    } else if (activity.id === current) {
      result.set(activity.id, { status: "current", blockedBy: null });
    } else if (blocker === null) {
      result.set(activity.id, { status: "available", blockedBy: null });
    } else {
      result.set(activity.id, { status: "locked", blockedBy: blocker.title });
    }
    if (blocker === null && activity.required && !done.has(activity.id)) blocker = activity;
  }
  return result;
}

export function stepNumber(activities: OutlineActivity[], activityId: string): number {
  const ordered = [...activities].sort((a, b) => a.position - b.position);
  return ordered.findIndex((a) => a.id === activityId) + 1;
}

export function isOpenable(status: ActivityStatus): boolean {
  return status === "completed" || status === "current" || status === "available";
}

export const STATUS_TEXT: Record<ActivityStatus, string> = {
  completed: "Completed",
  current: "Current",
  available: "Available",
  locked: "Locked",
  pending: "Not yet generated",
};
