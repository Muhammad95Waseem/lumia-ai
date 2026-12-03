"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Button } from "@/components/ui/Button";
import { toErrorInfo, type AppErrorInfo } from "@/lib/chat/errors";
import { requestHint } from "@/lib/practice/sandboxApi";
import {
  MAX_HINT_LEVEL,
  nextHintLevel,
  type SandboxAction,
  type SandboxState,
} from "@/lib/practice/sandboxState";
import styles from "./HintPanel.module.css";

// SBX-21: four levels, one at a time. The level in use is shown ("Hint 2 of 4").
export function HintPanel({
  taskId,
  state,
  dispatch,
  disabled,
  onGone,
}: {
  taskId: string;
  state: SandboxState;
  dispatch: (a: SandboxAction) => void;
  disabled: boolean;
  onGone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorInfo | null>(null);
  const next = nextHintLevel(state.hintLevel);

  const ask = () => {
    if (next === null || busy || disabled) return;
    setBusy(true);
    setError(null);
    requestHint(taskId, next)
      .then((hint) => dispatch({ type: "hint_ok", hint }))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) onGone();
        setError(toErrorInfo(err));
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className={styles.section} aria-label="Hints">
      <h2 className={styles.heading}>Hints</h2>
      {state.hintLevel > 0 ? (
        <p className={styles.level}>
          Hint {state.hintLevel} of {MAX_HINT_LEVEL}
        </p>
      ) : (
        <p className={styles.level}>
          Stuck? Hints go from a concept to partial code, one step at a time.
        </p>
      )}
      {state.hints.map((h) => (
        <div key={h.level} className={styles.hint}>
          <p className={styles.hintLevel}>Hint {h.level}</p>
          <MarkdownView text={h.text} />
        </div>
      ))}
      {state.hintLevel > 0 && state.hints.length === 0 ? (
        <p className={styles.level}>
          You already used hints up to level {state.hintLevel} in this session.
        </p>
      ) : null}
      {error ? <ErrorPanel info={error} onRetry={ask} retrying={busy} /> : null}
      {next === null ? (
        <p className={styles.level}>All four hints used.</p>
      ) : (
        <Button variant="secondary" size="sm" onClick={ask} loading={busy} disabled={disabled}>
          {state.hintLevel === 0 ? "Get a hint" : `Next hint (${next} of ${MAX_HINT_LEVEL})`}
        </Button>
      )}
    </section>
  );
}
