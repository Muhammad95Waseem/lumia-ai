"use client";

import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { Spinner } from "@/components/ui/Spinner";
import { offerLabel, modeLabel, summaryLine } from "@/lib/chat/modes";
import { isLive, type Turn } from "@/lib/chat/turn";
import type { PendingView } from "@/lib/chat/merge";
import type { Mode, ResourceCard } from "@/lib/chat/types";
import type { CourseJobInfo } from "@/lib/chat/useCourseJob";
import { useChat } from "@/lib/stores/chat";
import { AssistantMessage } from "./AssistantMessage";
import { ErrorPanel } from "./ErrorPanel";
import { FailedModePanel } from "./FailedModePanel";
import { CardRow } from "./ResultCards";
import { UserMessage } from "./UserMessage";
import styles from "./Messages.module.css";

const STAGES = new Map([
  ["validating", "Validating…"],
  ["saving", "Saving…"],
  ["compiling", "Compiling…"],
  ["running", "Running…"],
  ["reviewing", "Reviewing…"],
]);

function stageText(turn: Turn): string {
  if (turn.stage)
    return STAGES.get(turn.stage) ?? `${turn.stage.charAt(0).toUpperCase()}${turn.stage.slice(1)}…`;
  const summary = summaryLine(turn.modes);
  return summary ? summary.replace("Will generate:", "Generating") + "…" : "Thinking…";
}

// The reply being received. It subscribes to the turn itself, so a token re-renders only this component and not
// the history above it (TD 6.8). `view` says which parts the stored rows already cover.
export function LiveTurn({
  turnKey,
  view,
  sessionId,
  courseJobs,
  onRetry,
  onRetryMode,
  onOffer,
  onFocusInput,
}: {
  turnKey: string;
  view: PendingView;
  sessionId: string | null;
  courseJobs: Record<string, CourseJobInfo>;
  onRetry: () => void;
  onRetryMode: (modes: Mode[], topic: string) => void;
  onOffer: (modes: Mode[], topic: string) => void;
  onFocusInput: () => void;
}) {
  const turn = useChat((s) => s.turns[turnKey]);
  const setModes = useChat((s) => s.setModes);
  if (!turn) return null;

  const live = isLive(turn.status);
  const done = turn.done;
  const extras = done && (done.errors.length > 0 || done.clarify || done.offer);

  return (
    <>
      {view.showUser ? <UserMessage content={turn.content} pending={live} /> : null}
      {view.showReply ? (
        <AssistantMessage
          text={turn.text}
          streaming={turn.status === "streaming"}
          stopped={turn.status === "stopped"}
        >
          {live && turn.text === "" ? (
            <span className={styles.pill}>
              <Spinner size={16} /> {stageText(turn)}
            </span>
          ) : null}
          {live && turn.text !== "" && turn.stage ? (
            <span className={styles.pill}>{stageText(turn)}</span>
          ) : null}
          {turn.status === "failed" && turn.error ? (
            <ErrorPanel info={turn.error} onRetry={onRetry} />
          ) : null}
          {done ? <CardRow cards={dedupe(done.cards)} courseJobs={courseJobs} /> : null}
          {done && done.cards.length > 0 ? <Chip tone="neutral">AI-generated</Chip> : null}
        </AssistantMessage>
      ) : null}

      {/* Failed modes, the clarifying question and the offer exist only in the live `done` event. */}
      {extras && done ? (
        <div className={styles.aiBody}>
          {sessionId
            ? done.errors.map((e) =>
                e.mode ? (
                  <FailedModePanel
                    key={e.mode}
                    sessionId={sessionId}
                    mode={e.mode}
                    message={e.message}
                    code={e.code}
                    onRetry={(m) => onRetryMode([m], turn.content)}
                  />
                ) : null,
              )
            : null}
          {done.clarify ? (
            <div className={styles.quick}>
              <button type="button" className={styles.quickButton} onClick={onFocusInput}>
                Describe the{" "}
                {done.clarify.modes.map((m) => modeLabel(m).toLowerCase()).join(" and ")} topic
              </button>
              <button
                type="button"
                className={styles.quickButton}
                onClick={() => {
                  setModes([]);
                  onFocusInput();
                }}
              >
                Turn modes off and chat
              </button>
            </div>
          ) : null}
          {done.offer ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => onOffer(done.offer?.modes ?? [], done.offer?.topic ?? "")}
            >
              {offerLabel(done.offer.modes)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className={styles.visuallyHidden} aria-live="polite">
        {turn.status === "done"
          ? "Reply complete."
          : turn.status === "stopped"
            ? "Reply stopped."
            : turn.status === "failed"
              ? "The reply failed."
              : live
                ? "Lumia is answering."
                : ""}
      </p>
    </>
  );
}

function dedupe(cards: readonly ResourceCard[]): ResourceCard[] {
  return cards.filter((c, i) => cards.findIndex((x) => x.id === c.id) === i);
}
