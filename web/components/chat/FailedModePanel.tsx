"use client";

import { Button } from "@/components/ui/Button";
import { IconWarning } from "@/components/ui/icons";
import { friendlyMessage } from "@/lib/chat/errors";
import { modeLabel } from "@/lib/chat/modes";
import type { Mode } from "@/lib/chat/types";
import { useChat } from "@/lib/stores/chat";
import styles from "./FailedModePanel.module.css";

const WHAT: Record<Mode, string> = {
  code: "The coding task",
  quiz: "The quiz",
  course: "The course",
};

// CHAT-16: the mode that failed shows its own message and Retry, without touching the one that worked.
export function FailedModePanel({
  sessionId,
  mode,
  message,
  code,
  onRetry,
}: {
  sessionId: string;
  mode: Mode;
  message?: string | undefined;
  code?: string | undefined;
  onRetry: (mode: Mode) => void;
}) {
  const gen = useChat((s) => s.gen[sessionId]);
  if (gen?.resolved.includes(mode)) return null;
  const busy = gen?.busy.includes(mode) ?? false;
  const latest = gen?.errors[mode];
  const text =
    latest?.message || message || friendlyMessage(latest?.code ?? code ?? "internal_error");
  return (
    <div className={styles.panel} role="alert">
      <IconWarning size={20} />
      <p className={styles.text}>
        {WHAT[mode]} couldn’t be generated. {text}
      </p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => onRetry(mode)}
        loading={busy}
        disabled={busy}
      >
        Retry {modeLabel(mode).toLowerCase()}
      </Button>
    </div>
  );
}
