"use client";

import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { buildChatPrefillHref } from "@/lib/chat/prefill";
import { isExpired } from "@/lib/practice/active";
import { loadActiveQuiz } from "@/lib/practice/sandboxApi";
import { useActiveSession } from "@/lib/practice/useActiveSession";
import { QuizStandalone } from "./QuizStandalone";
import styles from "./QuizLoader.module.css";

// A Server Component cannot call the API without the user's token, so the active quiz is loaded here.
export function QuizLoader() {
  const { state, accept, reload, recheck } = useActiveSession(loadActiveQuiz);

  const toChat = (
    <Link href={buildChatPrefillHref("quiz", "")} className={styles.link}>
      Open the Chatbox
    </Link>
  );

  if (state.status === "loading") {
    return (
      <div className={styles.skeleton} aria-busy="true">
        <Skeleton height={520} radius={28} />
        <Skeleton height={520} radius={28} />
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={reload} />;
  if (state.status === "empty") {
    return (
      <EmptyState
        title="No active quiz"
        message="Open the Chatbox, turn on Quiz, and describe a topic."
        action={toChat}
      />
    );
  }
  // The server enforces the real expiry; this only chooses the message.
  if (isExpired(state.data.expires_at, Date.now())) {
    return (
      <EmptyState
        title="This quiz has expired"
        message="Quizzes last 24 hours after your last activity. Ask the Chatbox for a new one."
        action={toChat}
      />
    );
  }
  return (
    <QuizStandalone
      quiz={state.data}
      replaced={state.replaced}
      gone={state.latest === null}
      onLoadCurrent={accept}
      onGone={recheck}
    />
  );
}
