"use client";

import { useEffect, useState } from "react";
import { pollJob } from "./jobs";
import type { JobStatus } from "./types";

export type JobPoll = { job: JobStatus | null; failed: boolean };

// Synchronises with a timer outside React: polls while the tab is visible and always cleans up.
export function usePollJob(jobId: string | null): JobPoll {
  const [state, setState] = useState<JobPoll>({ job: null, failed: false });

  useEffect(() => {
    if (!jobId) return undefined;
    const controller = new AbortController();
    void pollJob(jobId, {
      signal: controller.signal,
      onStatus: (job) => setState({ job, failed: false }),
      onError: () => setState((s) => ({ ...s, failed: true })),
    });
    return () => controller.abort();
  }, [jobId]);

  return state;
}
