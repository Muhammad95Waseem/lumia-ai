import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, api } from "@/lib/api";
import type { Database } from "@/lib/db-types";
import { asString, isRecord } from "./guards";
import { sleep, waitUntilVisible } from "./timing";
import type { JobStatus } from "./types";

export const JOB_POLL_MS = 3000;

export function isJobTerminal(status: JobStatus["status"]): boolean {
  return status === "done" || status === "failed" || status === "dead";
}

// "Writing modules · step 2 of 5" from the job progress; the server message wins when present.
export function jobStageLabel(job: JobStatus): string {
  const p = job.progress;
  if (job.status === "queued" || p.stage === "queued") return "Queued";
  if (p.message) return p.message;
  const names = {
    outline: "Planning the outline",
    modules: "Writing modules",
    activities: "Building activities",
    finishing: "Finishing up",
  } as const;
  const base = p.stage ? names[p.stage] : "Generating";
  return p.total_steps > 0 ? `${base} · step ${p.step} of ${p.total_steps}` : base;
}

export type PollOptions = {
  onStatus: (job: JobStatus) => void;
  onError?: (err: unknown) => void;
  signal: AbortSignal;
  intervalMs?: number;
  fetchJob?: (jobId: string, signal: AbortSignal) => Promise<JobStatus>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  visible?: (signal?: AbortSignal) => Promise<void>;
};

// GET /v1/jobs/{id} every 3 s while the tab is visible; stops on a terminal status, on abort and on 404 (TD 6.4).
export async function pollJob(jobId: string, opts: PollOptions): Promise<void> {
  const fetchJob = opts.fetchJob ?? ((id, signal) => api<JobStatus>(`/v1/jobs/${id}`, { signal }));
  const wait = opts.sleep ?? sleep;
  const visible = opts.visible ?? waitUntilVisible;
  let failures = 0;
  while (!opts.signal.aborted) {
    await visible(opts.signal);
    if (opts.signal.aborted) return;
    try {
      const job = await fetchJob(jobId, opts.signal);
      failures = 0;
      opts.onStatus(job);
      if (isJobTerminal(job.status)) return;
    } catch (err) {
      if (opts.signal.aborted) return;
      failures += 1;
      if ((err instanceof ApiError && err.status === 404) || failures >= 5) {
        opts.onError?.(err);
        return;
      }
    }
    await wait(opts.intervalMs ?? JOB_POLL_MS, opts.signal);
  }
}

// The course card finds its job through the course row (RLS), as agreed in SD3.
export async function fetchCourseJob(
  client: SupabaseClient<Database>,
  courseId: string,
): Promise<{ jobId: string | null; state: string | null }> {
  const { data, error } = await client
    .from("courses")
    .select("job_id,generation_state")
    .eq("id", courseId)
    .maybeSingle();
  if (error) throw new Error("course_load_failed", { cause: error });
  const row: unknown = data;
  return isRecord(row)
    ? { jobId: asString(row.job_id), state: asString(row.generation_state) }
    : { jobId: null, state: null };
}
