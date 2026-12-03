// Starts one topic-matching run. Called only by lumia-api (`start_workflow`), never by the browser (Contract 8).
import { timingSafeEqual } from "node:crypto";
import { start } from "workflow/api";

import { topicMatchingWorkflow } from "@/workflows/topic-matching";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sameSecret(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function reply(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const expected = process.env.WORKFLOW_START_SECRET;
  if (!expected || !sameSecret(request.headers.get("x-workflow-secret"), expected)) {
    return reply(401, { error: "unauthorized" });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply(400, { error: "invalid_json" });
  }
  const { user_id: userId, event_id: eventId } = (body ?? {}) as Record<string, unknown>;
  if (
    typeof userId !== "string" ||
    typeof eventId !== "string" ||
    !UUID.test(userId) ||
    !UUID.test(eventId)
  ) {
    return reply(400, { error: "invalid_input" });
  }

  const run = await start(topicMatchingWorkflow, [{ userId, eventId }]);
  return reply(202, { runId: run.runId });
}
