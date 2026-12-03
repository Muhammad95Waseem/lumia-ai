import { ChatStage } from "@/components/chat/ChatStage";
import { parsePrefill } from "@/lib/chat/prefill";
import { requireUser } from "@/lib/session";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// /chat: the welcome screen of a new conversation. /chat?mode=…&topic=… arrives pre-filled and is never auto-sent.
export default async function ChatPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await searchParams;
  const first = (name: string): string | null => {
    const v = params[name];
    return (Array.isArray(v) ? v[0] : v) ?? null;
  };
  return (
    <ChatStage
      key="new"
      sessionId={null}
      title={null}
      initialRows={[]}
      hasMore={false}
      resources={[]}
      courseJobs={{}}
      runningUserMessageId={null}
      prefill={parsePrefill({ get: first })}
      timezone={user.timezone}
    />
  );
}
