"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { IconMenu } from "@/components/ui/icons";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { toast } from "@/lib/stores/ui";
import { formatLocal } from "@/lib/format";
import { ROUTES } from "@/lib/routes";
import { toErrorInfo } from "@/lib/chat/errors";
import { autoNavigateHref } from "@/lib/chat/generate";
import { buildThread, mergeRows, modesUsed, pendingView } from "@/lib/chat/merge";
import { fetchMessagesPage } from "@/lib/chat/messages";
import { chipLabel } from "@/lib/chat/modes";
import type { Prefill } from "@/lib/chat/prefill";
import { quotaView } from "@/lib/chat/quota";
import { recoverGeneration, waitForGeneration } from "@/lib/chat/recover";
import { regenerate } from "@/lib/chat/regenerate";
import {
  currentUnsavedFlags,
  replacementMessage,
  replacementTargets,
  type ReplaceTarget,
} from "@/lib/chat/replace";
import { retryTurn, sendMessage, stopTurn, type SendCallbacks } from "@/lib/chat/send";
import { MAX_PROMPT_LENGTH } from "@/lib/chat/prefill";
import { NEW_KEY, isLive } from "@/lib/chat/turn";
import type { Mode, MessageRow, ResourceRow } from "@/lib/chat/types";
import type { CourseJobInfo } from "@/lib/chat/useCourseJob";
import { useLimits } from "@/lib/chat/useLimits";
import { createClient } from "@/lib/supabase/browser";
import { useChat } from "@/lib/stores/chat";
import { Chip } from "@/components/ui/Chip";
import { LiveTurn } from "./LiveTurn";
import { MessageList } from "./MessageList";
import { ModeToggles } from "./ModeToggles";
import { PromptInput } from "./PromptInput";
import { EXAMPLE_PROMPTS, WelcomeScreen } from "./WelcomeScreen";
import messageStyles from "./Messages.module.css";
import styles from "./ChatStage.module.css";

export type ChatStageProps = {
  sessionId: string | null;
  title: string | null;
  initialRows: MessageRow[];
  hasMore: boolean;
  resources: ResourceRow[];
  courseJobs: Record<string, CourseJobInfo>;
  runningUserMessageId: string | null;
  prefill: Prefill | null;
  timezone: string;
};

type Confirm = { targets: ReplaceTarget[]; run: () => void };

export function ChatStage(props: ChatStageProps) {
  const {
    sessionId,
    title,
    initialRows,
    hasMore,
    resources,
    courseJobs,
    runningUserMessageId,
    prefill,
    timezone,
  } = props;
  const router = useRouter();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const activeSessionId = useChat((s) => s.activeSessionId);
  const modes = useChat((s) => s.modes);
  const setDrawer = useChat((s) => s.setDrawer);
  // The conversation this screen acts on. Right after the first message the id exists before the URL has moved.
  const currentSession = sessionId ?? activeSessionId;
  const turnKey = currentSession ?? NEW_KEY;
  const turnStatus = useChat((s) => s.turns[turnKey]?.status);
  const turnMessageId = useChat((s) => s.turns[turnKey]?.clientMessageId);
  const turnHasExtras = useChat((s) => {
    const d = s.turns[turnKey]?.done;
    return !!d && (d.errors.length > 0 || !!d.clarify || !!d.offer);
  });

  const [earlier, setEarlier] = useState<{ rows: MessageRow[]; hasMore: boolean } | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [tick, setTick] = useState(0);

  const rows = mergeRows(earlier?.rows ?? [], initialRows);
  const thread = buildThread(rows, resources);
  const live = turnStatus ? isLive(turnStatus) : false;
  const view = pendingView(
    rows,
    turnStatus && turnMessageId
      ? { clientMessageId: turnMessageId, status: turnStatus }
      : undefined,
  );

  const runningMessageId = runningUserMessageId
    ? (rows.find((r) => r.id === runningUserMessageId)?.clientMessageId ?? null)
    : null;
  const stillRunning =
    runningMessageId !== null &&
    !rows.some((r) => r.role === "assistant" && r.clientMessageId === runningMessageId);
  const showWelcome = rows.length === 0 && !turnStatus && !stillRunning;

  const limits = useLimits(tick);
  const quota = quotaView(limits, modes, (iso) => formatLocal(iso, timezone, "time"));

  // Opening a conversation resets the toggles (a reopened chat starts all-off). Declared before the prefill effect.
  useEffect(() => {
    useChat.getState().setActiveSession(sessionId);
  }, [sessionId]);

  // /chat?mode=…&topic=… fills the toggle and the input. It never sends (SD3).
  useEffect(() => {
    if (!prefill) return;
    const chat = useChat.getState();
    chat.setModes(prefill.modes);
    chat.setDraft(prefill.topic);
    inputRef.current?.focus();
    router.replace(ROUTES.chat);
  }, [prefill, router]);

  // The stored rows now cover the turn: drop the local copy, unless it still carries buttons (offer, Retry).
  useEffect(() => {
    if (view.settled && !turnHasExtras) useChat.getState().clearTurn(turnKey);
  }, [view.settled, turnHasExtras, turnKey]);

  // A page loaded while the server was still generating (CHAT-22): wait for the stored answer, then re-read it.
  useEffect(() => {
    if (!sessionId || !runningMessageId || !stillRunning || turnStatus) return undefined;
    const controller = new AbortController();
    void waitForGeneration({
      recover: () => recoverGeneration(createClient(), sessionId, runningMessageId),
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted && result.kind !== "running") router.refresh();
    });
    return () => controller.abort();
  }, [sessionId, runningMessageId, stillRunning, turnStatus, router]);

  const goToResource = (sid: string | null, href: string | null) => {
    // Only when the user is still looking at this conversation (CHAT-12).
    if (href && sid && useChat.getState().activeSessionId === sid) router.push(href);
  };

  const callbacks: SendCallbacks = {
    onSessionCreated: (id) => router.replace(`/chat/${id}`),
    onSettled: ({ sessionId: sid, status }) => {
      router.refresh();
      setTick((t) => t + 1);
      if (status === "done" && sid)
        goToResource(sid, autoNavigateHref(useChat.getState().turns[sid]?.done?.cards ?? []));
    },
  };

  const guarded = (targetModes: readonly Mode[], run: () => void) => {
    const targets = replacementTargets(targetModes, currentUnsavedFlags());
    if (targets.length > 0) setConfirm({ targets, run });
    else run();
  };

  const handleSend = () => {
    const { draft, modes: active } = useChat.getState();
    const text = draft.trim();
    if (text === "" || text.length > MAX_PROMPT_LENGTH) return;
    guarded(
      active,
      () =>
        void sendMessage({ sessionId: currentSession, content: text, modes: active }, callbacks),
    );
  };

  const handleRegenerate = (targetModes: Mode[], topic: string) => {
    if (!currentSession || targetModes.length === 0) return;
    const sid = currentSession;
    guarded(targetModes, () => {
      void regenerate(
        { sessionId: sid, modes: targetModes, topic },
        {
          onCards: (cards) => goToResource(sid, autoNavigateHref(cards)),
          onSettled: () => {
            router.refresh();
            setTick((t) => t + 1);
          },
        },
      );
    });
  };

  const loadEarlier = (keepPosition: () => void) => {
    const first = rows[0];
    if (!sessionId || !first || loadingEarlier) return;
    setLoadingEarlier(true);
    fetchMessagesPage(createClient(), sessionId, first.seq)
      .then((page) => {
        setEarlier((prev) => ({
          rows: [...page.rows, ...(prev?.rows ?? [])],
          hasMore: page.hasMore,
        }));
        keepPosition();
      })
      .catch((err: unknown) => toast("error", toErrorInfo(err).message))
      .finally(() => setLoadingEarlier(false));
  };

  const usedLabel = chipLabel(modesUsed(rows));

  return (
    <section className={styles.stage} aria-label="Conversation">
      <header className={styles.header}>
        <button
          type="button"
          className={styles.drawerButton}
          aria-label="Open chat history"
          onClick={() => setDrawer(true)}
        >
          <IconMenu size={20} />
        </button>
        {showWelcome ? null : (
          <>
            <h1 className={styles.title}>{title ?? "New chat"}</h1>
            {usedLabel ? <Chip tone="neutral">{usedLabel}</Chip> : null}
          </>
        )}
      </header>

      {showWelcome ? (
        <div className={styles.welcome}>
          <WelcomeScreen />
        </div>
      ) : (
        <MessageList
          sessionId={currentSession}
          thread={thread}
          courseJobs={courseJobs}
          hasMore={earlier ? earlier.hasMore : hasMore}
          loadingEarlier={loadingEarlier}
          onLoadEarlier={loadEarlier}
          onRetryMode={handleRegenerate}
        >
          {stillRunning ? (
            <div className={messageStyles.aiRow}>
              <span className={messageStyles.pill} role="status">
                Lumia is still answering…
              </span>
            </div>
          ) : null}
          <LiveTurn
            turnKey={turnKey}
            view={view}
            sessionId={currentSession}
            courseJobs={courseJobs}
            onRetry={() => void retryTurn(turnKey, callbacks)}
            onRetryMode={handleRegenerate}
            onOffer={handleRegenerate}
            onFocusInput={() => inputRef.current?.focus()}
          />
        </MessageList>
      )}

      <div className={styles.toggles}>
        <ModeToggles />
      </div>

      <div className={styles.input}>
        <PromptInput
          live={live}
          quota={quota}
          inputRef={inputRef}
          onSend={handleSend}
          onStop={() => stopTurn(turnKey)}
        />
        {showWelcome ? (
          <div className={styles.examples}>
            {EXAMPLE_PROMPTS.map((text) => (
              <button
                key={text}
                type="button"
                className={styles.example}
                onClick={() => {
                  useChat.getState().setDraft(text); // fills the input; it does not send (PRD 6.3.2)
                  inputRef.current?.focus();
                }}
              >
                {text}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title="Replace your current work?"
        message={confirm ? replacementMessage(confirm.targets) : ""}
        confirmLabel="Replace"
        onConfirm={() => {
          const run = confirm?.run;
          setConfirm(null);
          run?.();
        }}
        onCancel={() => setConfirm(null)}
      />
    </section>
  );
}
