"use client";
import { useCallback, useReducer, useRef } from "react";
import { newIdempotencyKey } from "@/lib/api";
import { completeActivity } from "./api";
import { completionReducer, saveErrorMessage, type CompletionState } from "./completion";
import type { CourseProgress } from "./types";

const INITIAL: CompletionState = { kind: "idle" };

/**
 * Saves the completion of one activity. The state becomes "saved" only after the server answered (CRS-18).
 * The idempotency key is kept across retries of the same attempt, so a retry can never count twice.
 */
export function useCompletion(courseId: string, activityId: string) {
  const [state, dispatch] = useReducer(completionReducer, INITIAL);
  const key = useRef<{ attemptId: string | null; value: string } | null>(null);
  const lastAttempt = useRef<string | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (attemptId: string | null): Promise<CourseProgress | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      lastAttempt.current = attemptId;
      dispatch({ type: "start" });
      if (key.current === null || key.current.attemptId !== attemptId) {
        key.current = { attemptId, value: newIdempotencyKey() };
      }
      try {
        const progress = await completeActivity(courseId, activityId, attemptId, key.current.value);
        key.current = null;
        dispatch({ type: "success", progress });
        return progress;
      } catch (error) {
        dispatch({ type: "failure", message: saveErrorMessage(error) });
        return null;
      } finally {
        inFlight.current = false;
      }
    },
    [courseId, activityId],
  );

  const retry = useCallback(() => run(lastAttempt.current), [run]);
  return { state, run, retry };
}
