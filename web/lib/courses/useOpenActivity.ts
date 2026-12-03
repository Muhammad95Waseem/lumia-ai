"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { openActivity } from "./api";
import { isActivityLocked } from "./errors";
import type { ActivityView } from "./types";

export type OpenState =
  | { kind: "loading" }
  | { kind: "pending" }
  | { kind: "locked" }
  | { kind: "error"; error: unknown }
  | { kind: "ready"; view: ActivityView };

/**
 * Opens an activity with POST .../open (contract §4.2). The call is a POST that needs the browser access token,
 * so it cannot run in a Server Component; this effect is the one place a mount fetch is allowed.
 */
export function useOpenActivity(
  courseId: string,
  activityId: string,
  pending: boolean,
  onLocked?: () => void,
) {
  const [state, setState] = useState<OpenState>(
    pending ? { kind: "pending" } : { kind: "loading" },
  );
  const [attempt, setAttempt] = useState(0);
  const lockedCallback = useRef(onLocked);
  useEffect(() => {
    lockedCallback.current = onLocked;
  });

  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    openActivity(courseId, activityId, controller.signal)
      .then((view) => setState({ kind: "ready", view }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const locked = isActivityLocked(error);
        setState(locked ? { kind: "locked" } : { kind: "error", error });
        if (locked) lockedCallback.current?.();
      });
    return () => controller.abort();
  }, [courseId, activityId, pending, attempt]);

  const reload = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  }, []);

  return { state, reload };
}
