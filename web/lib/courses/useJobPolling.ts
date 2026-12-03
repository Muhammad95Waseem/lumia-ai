"use client";
import { useEffect, useRef, useState } from "react";
import { getJob } from "./api";
import { isTerminalJob } from "./status";
import type { JobStatus } from "./types";

const POLL_MS = 3000; // TD §6.4: every 3 seconds while the tab is visible

/** Polls GET /v1/jobs/{id}; stops on a hidden tab, on unmount and on a terminal status. */
export function useJobPolling(
  jobId: string | null,
  onChange: (job: JobStatus) => void,
): JobStatus | null {
  const [job, setJob] = useState<JobStatus | null>(null);
  const callback = useRef(onChange);
  useEffect(() => {
    callback.current = onChange;
  });

  // Synchronises with a timer and the page visibility, which live outside React.
  useEffect(() => {
    if (jobId === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const controller = new AbortController();

    const tick = async (): Promise<void> => {
      timer = undefined;
      if (stopped || document.hidden) return; // resumes from onVisibility
      try {
        const next = await getJob(jobId, controller.signal);
        if (stopped) return;
        setJob(next);
        callback.current(next);
        if (isTerminalJob(next.status)) return;
      } catch {
        if (stopped) return;
        // A failed poll keeps the last known state and tries again on the next beat.
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    const onVisibility = (): void => {
      if (!document.hidden && timer === undefined) void tick();
    };

    void tick();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [jobId]);

  return job;
}
