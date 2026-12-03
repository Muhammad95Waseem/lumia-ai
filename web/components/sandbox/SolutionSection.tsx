"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { toErrorInfo, type AppErrorInfo } from "@/lib/chat/errors";
import { fenceCode } from "@/lib/practice/fence";
import { revealSolution } from "@/lib/practice/sandboxApi";
import {
  solutionNeedsConfirmation,
  type SandboxAction,
  type SandboxState,
} from "@/lib/practice/sandboxState";
import styles from "./HintPanel.module.css";

// SBX-22: the solution is withheld. After a submission it can be opened; before that it needs a confirmation
// that says it ends the learning attempt for scoring.
export function SolutionSection({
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
  const [confirming, setConfirming] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppErrorInfo | null>(null);

  const load = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    revealSolution(taskId)
      .then((solution) => {
        dispatch({ type: "solution_ok", solution });
        setConfirming(false);
        setOpen(true);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) onGone();
        setError(toErrorInfo(err));
        setConfirming(false);
      })
      .finally(() => setBusy(false));
  };

  const start = () => {
    if (state.solution) setOpen(true);
    else if (solutionNeedsConfirmation(state.submissions)) setConfirming(true);
    else load();
  };

  return (
    <section className={styles.section} aria-label="Solution">
      <h2 className={styles.heading}>Solution</h2>
      {state.solutionViewed ? <Chip tone="warning">Solution viewed</Chip> : null}
      {error ? <ErrorPanel info={error} onRetry={start} retrying={busy} /> : null}
      <Button
        variant="ghost"
        size="sm"
        onClick={start}
        loading={busy && !confirming}
        disabled={disabled}
      >
        {state.solution ? "View solution again" : "Show full solution"}
      </Button>

      <ConfirmDialog
        open={confirming}
        title="Show the full solution?"
        message="This ends your learning attempt for scoring: the task is marked “Solution viewed” and cannot count as Demonstrated evidence for the topic."
        confirmLabel="Show solution"
        onConfirm={load}
        onCancel={() => setConfirming(false)}
      />
      <Modal
        open={open && state.solution !== null}
        title="Full solution"
        onClose={() => setOpen(false)}
        size="lg"
      >
        {state.solution ? (
          <div className={styles.solution}>
            <MarkdownView text={fenceCode(state.solution.code, state.solution.language)} />
            <MarkdownView text={state.solution.explanation} />
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
