/**
 * Course generation workflow (Contract section 8, TD 4.10).
 *
 * Thin on purpose: every decision and every byte of content lives in the Python steps
 * (`POST {API_INTERNAL_URL}/api/internal/steps/<name>`). The workflow only walks the unit list, retries a failed step
 * twice, waits while another generation holds the global slot, and always ends with `course-finish`.
 *
 * Order: outline -> for each module: its readings, then its coding tasks and quizzes -> finish. A module is therefore
 * openable as soon as its own parts exist (CRS-2). A run on a failed course skips what is already saved: the steps are
 * idempotent and the outline step returns each activity's `ready` flag.
 *
 * UNVERIFIED: gate IG-7. The directive syntax ("use workflow", "use step"), the `start()` import in the route and the
 * Hobby-plan limits were not run here. Check with:  npm run build  and one real generation against a preview deployment.
 * Nothing below depends on SDK retry options; retries and waits are plain loops so the file keeps working if they differ.
 */

export type CourseGenerationInput = { job_id: string; user_id: string; course_id: string };

type ActivityRef = { activity_id: string; type: "reading" | "coding" | "quiz"; ready: boolean };
type ModuleRef = { module_id: string; activities: ActivityRef[] };
type OutlineResult = { waiting?: boolean; skipped?: string; modules: ModuleRef[] };
type StepResult<T> = { ok: true; data: T } | { ok: false; status: number; code: string };

const ATTEMPTS = 3; // the first try and two retries (TD 4.10)
const QUEUE_POLL_MS = 20_000;
const QUEUE_POLLS = 90; // about 30 minutes of waiting for the global slot

async function pause(ms: number): Promise<void> {
  "use step";
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** One HTTPS call to a Python step. Returns a result object instead of throwing so nothing depends on how the SDK serialises errors. */
async function callStep<T>(name: string, payload: Record<string, unknown>): Promise<StepResult<T>> {
  "use step";
  const base = process.env.API_INTERNAL_URL;
  const secret = process.env.INTERNAL_API_SECRET;
  if (!base || !secret) return { ok: false, status: 500, code: "internal_error" };
  try {
    const res = await fetch(`${base}/api/internal/steps/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": secret },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    const text = await res.text();
    if (res.ok) return { ok: true, data: JSON.parse(text) as T };
    let code = "internal_error";
    try {
      code = (JSON.parse(text) as { error?: { code?: string } }).error?.code ?? code;
    } catch {
      /* not JSON: keep the default code */
    }
    return { ok: false, status: res.status, code };
  } catch {
    return { ok: false, status: 503, code: "ai_unavailable" };
  }
}

/** Retry a step twice. A 4xx answer (bad payload, missing course) is final: retrying cannot change it. */
async function withRetries<T>(
  name: string,
  payload: Record<string, unknown>,
): Promise<StepResult<T>> {
  let last: StepResult<T> = { ok: false, status: 500, code: "internal_error" };
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    last = await callStep<T>(name, payload);
    if (last.ok || (last.status >= 400 && last.status < 500 && last.status !== 429)) return last;
    if (attempt < ATTEMPTS) await pause(2_000 * attempt * attempt);
  }
  return last;
}

async function outlineWhenFree(input: CourseGenerationInput): Promise<StepResult<OutlineResult>> {
  for (let poll = 0; poll < QUEUE_POLLS; poll++) {
    const res = await withRetries<OutlineResult>("course-outline", input);
    if (!res.ok || !res.data.waiting) return res;
    await pause(QUEUE_POLL_MS); // another course is being generated: the job shows "queued" meanwhile
  }
  return { ok: false, status: 503, code: "ai_busy" };
}

export async function courseGeneration(input: CourseGenerationInput): Promise<{ state: string }> {
  "use workflow";
  let failure: string | null = null;

  const outline = await outlineWhenFree(input);
  if (!outline.ok) {
    failure = outline.code;
  } else if (outline.data.skipped) {
    return { state: "skipped" }; // the course was deleted while it was queued
  } else {
    for (const m of outline.data.modules) {
      const mod = await withRetries("course-module", { ...input, module_id: m.module_id });
      if (!mod.ok) {
        failure = mod.code;
        break;
      }
      for (const a of m.activities) {
        if (a.type === "reading" || a.ready) continue;
        const res = await withRetries("course-activity", { ...input, activity_id: a.activity_id });
        if (!res.ok) {
          failure = res.code;
          break;
        }
      }
      if (failure) break;
    }
  }

  // Always close the job: `done` makes the course ready, `failed` marks it, refunds once and keeps the completed parts for Retry.
  const finish = await withRetries<{ state: string }>(
    "course-finish",
    failure ? { ...input, outcome: "failed", error_code: failure } : { ...input, outcome: "done" },
  );
  return { state: finish.ok ? finish.data.state : "failed" };
}
