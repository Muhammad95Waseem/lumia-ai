"use client";

import { useEffect, useRef, type ReactNode, type UIEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import type { ThreadMessage } from "@/lib/chat/merge";
import type { Mode } from "@/lib/chat/types";
import type { CourseJobInfo } from "@/lib/chat/useCourseJob";
import { AssistantMessage } from "./AssistantMessage";
import { FailedModePanel } from "./FailedModePanel";
import { CardRow } from "./ResultCards";
import { UserMessage } from "./UserMessage";
import styles from "./MessageList.module.css";

const NEAR_BOTTOM_PX = 120;

// The stored thread in `seq` order, then whatever the live turn adds (children). The list keeps the view pinned to
// the bottom while the reply grows, unless the reader scrolled up.
export function MessageList({
  sessionId,
  thread,
  courseJobs,
  hasMore,
  loadingEarlier,
  onLoadEarlier,
  onRetryMode,
  children,
}: {
  sessionId: string | null;
  thread: ThreadMessage[];
  courseJobs: Record<string, CourseJobInfo>;
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: (keepPosition: () => void) => void;
  onRetryMode: (modes: Mode[], topic: string) => void;
  children?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };

  // Growth of the content (tokens, cards) keeps the bottom in view; a ResizeObserver avoids a render per token.
  useEffect(() => {
    const box = content.current;
    const el = scroller.current;
    if (!box || !el || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // "Load earlier messages" must not move what the reader is looking at (CHAT-20).
  const loadEarlier = () => {
    const el = scroller.current;
    if (!el) return;
    const before = el.scrollHeight;
    onLoadEarlier(() => {
      requestAnimationFrame(() => {
        el.scrollTop += el.scrollHeight - before;
      });
    });
  };

  const userFor = (clientMessageId: string) =>
    thread.find((m) => m.row.role === "user" && m.row.clientMessageId === clientMessageId);

  return (
    <div className={styles.scroller} ref={scroller} onScroll={onScroll}>
      <div className={styles.content} ref={content}>
        {hasMore ? (
          <div className={styles.more}>
            <Button variant="secondary" size="sm" onClick={loadEarlier} loading={loadingEarlier}>
              Load earlier messages
            </Button>
          </div>
        ) : null}
        {thread.map(({ row, cards, retryModes }) =>
          row.role === "user" ? (
            <UserMessage key={row.id} content={row.content} />
          ) : (
            <AssistantMessage
              key={row.id}
              text={row.content}
              stopped={row.status === "stopped"}
              failed={row.status === "failed"}
            >
              <CardRow cards={cards} courseJobs={courseJobs} />
              {cards.length > 0 ? <Chip tone="neutral">AI-generated</Chip> : null}
              {sessionId
                ? retryModes.map((mode) => (
                    <FailedModePanel
                      key={mode}
                      sessionId={sessionId}
                      mode={mode}
                      onRetry={(m) =>
                        onRetryMode([m], userFor(row.clientMessageId)?.row.content ?? "")
                      }
                    />
                  ))
                : null}
            </AssistantMessage>
          ),
        )}
        {children}
      </div>
    </div>
  );
}
