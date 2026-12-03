/**
 * Start route of the course-generation workflow (Contract section 8). Called server to server by the API
 * (`jobs.start_workflow`) with the header `x-workflow-secret`; it is not a browser endpoint.
 *
 * UNVERIFIED: gate IG-7. The `start` import from "workflow/api" is the Vercel Workflow DevKit entry point as documented
 * at the time of writing; confirm with `npm run build` before relying on it.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { start } from "workflow/api";

import { courseGeneration, type CourseGenerationInput } from "@/workflows/course-generation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Constant-time comparison (hash both sides so the buffers have equal length). */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function fail(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message, details: {}, request_id: null } }, { status });
}

export async function POST(req: Request): Promise<NextResponse> {
  const expected = process.env.WORKFLOW_START_SECRET;
  const given = req.headers.get("x-workflow-secret");
  if (!expected || !given || !sameSecret(given, expected))
    return fail(401, "unauthenticated", "Not allowed.");

  let body: Partial<CourseGenerationInput>;
  try {
    body = (await req.json()) as Partial<CourseGenerationInput>;
  } catch {
    return fail(400, "validation_error", "The body must be JSON.");
  }
  const { job_id, user_id, course_id } = body;
  if (![job_id, user_id, course_id].every((v) => typeof v === "string" && UUID.test(v))) {
    return fail(422, "validation_error", "job_id, user_id and course_id must be UUIDs.");
  }

  const run = await start(courseGeneration, [
    { job_id, user_id, course_id } as CourseGenerationInput,
  ]);
  return NextResponse.json({ run_id: run.runId }, { status: 202 });
}
