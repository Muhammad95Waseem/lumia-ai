"use client";

import Link from "next/link";
import { useEffect } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { buildChatPrefillHref } from "@/lib/chat/prefill";
import { isExpired } from "@/lib/practice/active";
import { loadActiveTask } from "@/lib/practice/sandboxApi";
import { useActiveSession } from "@/lib/practice/useActiveSession";
import { useSandbox } from "@/lib/stores/sandbox";
import { ReplacedBanner } from "./ReplacedBanner";
import { SandboxWorkspace } from "./SandboxWorkspace";
import styles from "./SandboxLoader.module.css";

// A Server Component cannot call the API without the user's token, so the active task is loaded here (START_HERE 2.2).
export function SandboxLoader() {
  const { state, accept, reload, recheck } = useActiveSession(loadActiveTask);
  const goneTick = useSandbox((s) => s.goneTick);
  const replaced = state.status === "ready" && state.replaced;

  // The editor goes read-only while the task is replaced elsewhere (EPH-5).
  useEffect(() => {
    useSandbox.getState().setReplaced(replaced);
    return () => useSandbox.getState().setReplaced(false);
  }, [replaced]);

  // A call said the task no longer exists: ask the server what the active task is now.
  useEffect(() => {
    if (goneTick > 0) recheck();
  }, [goneTick, recheck]);

  const toChat = (
    <Link href={buildChatPrefillHref("code", "")} className={styles.link}>
      Open the Chatbox
    </Link>
  );

  if (state.status === "loading") {
    return (
      <div className={styles.skeleton} aria-busy="true">
        <Skeleton height="100%" radius={28} />
        <div className={styles.skeletonRight}>
          <Skeleton height="100%" radius={28} />
          <Skeleton height="100%" radius={28} />
        </div>
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={reload} />;
  if (state.status === "empty") {
    // SBX-14
    return (
      <EmptyState
        title="No active coding task"
        message="Open the Chatbox, turn on Code, and describe a task."
        action={toChat}
      />
    );
  }
  // `Date.now()` is read once per render of an already loaded page; the server enforces the real expiry.
  if (isExpired(state.data.expires_at, Date.now())) {
    return (
      <EmptyState
        title="This task has expired"
        message="Tasks last 24 hours after your last activity. Ask the Chatbox for a new one."
        action={toChat}
      />
    );
  }
  return (
    <div className={styles.page}>
      {replaced ? <ReplacedBanner gone={state.latest === null} onLoad={accept} /> : null}
      <div className={styles.workspace}>
        <SandboxWorkspace key={state.data.id} task={state.data} mode="standalone" />
      </div>
    </div>
  );
}
