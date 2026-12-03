import { notFound } from "next/navigation";
import { ChatStage } from "@/components/chat/ChatStage";
import { UUID_RE } from "@/lib/chat/guards";
import { fetchCourseJob } from "@/lib/chat/jobs";
import {
  fetchMessagesPage,
  fetchResources,
  fetchRunningGeneration,
  fetchSessionTitle,
} from "@/lib/chat/messages";
import type { CourseJobInfo } from "@/lib/chat/useCourseJob";
import { requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

// Messages, cards and course jobs are read here through RLS with explicit column lists; messages are ordered by `seq`.
export default async function ChatSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  if (!UUID_RE.test(sessionId)) notFound();
  const user = await requireUser();
  const client = await createClient();

  const [title, page, resources, running] = await Promise.all([
    fetchSessionTitle(client, sessionId),
    fetchMessagesPage(client, sessionId, null),
    fetchResources(client, sessionId),
    fetchRunningGeneration(client, sessionId),
  ]);
  if (title === null) notFound();

  const courseJobs: Record<string, CourseJobInfo> = {};
  await Promise.all(
    resources
      .filter((r) => r.kind === "course" && r.refId !== null && r.state === "available")
      .map(async (r) => {
        if (r.refId) courseJobs[r.refId] = await fetchCourseJob(client, r.refId);
      }),
  );

  return (
    <ChatStage
      key={sessionId}
      sessionId={sessionId}
      title={title}
      initialRows={page.rows}
      hasMore={page.hasMore}
      resources={resources}
      courseJobs={courseJobs}
      runningUserMessageId={running?.userMessageId ?? null}
      prefill={null}
      timezone={user.timezone}
    />
  );
}
