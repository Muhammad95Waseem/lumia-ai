// Topic matching Workflow (Contract 8). Thin on purpose: all logic is in the Python step `match-topics`.
// UNVERIFIED (gate IG-7): the Workflow SDK directives and limits were checked against workflow@5.4.0 types and docs,
// not against a live Vercel deployment.
import { FatalError, RetryableError, getStepMetadata } from "workflow";

export type TopicMatchingInput = { userId: string; eventId: string };
export type TopicMatchingResult = { status: string; matched: number };

// Three attempts in total, the same limit as the database (`claim_topic_match` dead-letters a job after the third),
// with a real backoff between them so a short outage of Gemini or the database does not use them all up (DSH-T4).
const BACKOFF_MS = [60_000, 600_000];

async function matchTopics(input: TopicMatchingInput): Promise<TopicMatchingResult> {
  "use step";

  const baseUrl = process.env.API_INTERNAL_URL;
  const secret = process.env.INTERNAL_API_SECRET;
  if (!baseUrl || !secret) {
    throw new FatalError("API_INTERNAL_URL and INTERNAL_API_SECRET must be set");
  }

  const response = await fetch(`${baseUrl}/api/internal/steps/match-topics`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-secret": secret },
    body: JSON.stringify({ user_id: input.userId, event_id: input.eventId }),
  });

  if (response.ok) {
    return (await response.json()) as TopicMatchingResult;
  }
  // 5xx and 429 are temporary (Gemini busy, database restart): retry. Anything else will not get better.
  if (response.status >= 500 || response.status === 429) {
    const { attempt } = getStepMetadata();
    const delay = BACKOFF_MS[Math.min(Math.max(attempt - 1, 0), BACKOFF_MS.length - 1)] ?? 60_000;
    throw new RetryableError(`match-topics answered ${response.status}`, { retryAfter: delay });
  }
  throw new FatalError(`match-topics answered ${response.status}`);
}

matchTopics.maxRetries = 2; // 1 first try + 2 retries = 3 attempts

export async function topicMatchingWorkflow(
  input: TopicMatchingInput,
): Promise<TopicMatchingResult> {
  "use workflow";

  return await matchTopics(input);
}
