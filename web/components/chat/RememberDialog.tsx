"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { toErrorInfo } from "@/lib/chat/errors";
import { fetchLearningProfile, type RememberView } from "@/lib/chat/remember";
import { formatLocal } from "@/lib/format";
import { createClient } from "@/lib/supabase/browser";
import { toast } from "@/lib/stores/ui";
import styles from "./RememberDialog.module.css";

type Load =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | { status: "ready"; view: RememberView };

// CHAT-29: a read-only view of what Lumia keeps, and a reset that leaves chats, courses and evidence alone.
export function RememberDialog({
  open,
  onClose,
  timezone,
}: {
  open: boolean;
  onClose: () => void;
  timezone: string;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Reads the stored profile each time the dialog opens (or after Retry / a reset).
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoad({ status: "loading" });
    fetchLearningProfile(createClient())
      .then((view) => {
        if (!cancelled) setLoad({ status: "ready", view });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ status: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [open, attempt]);

  const reset = () => {
    if (resetting) return;
    setResetting(true);
    api<void>("/v1/profile/learning/reset", { method: "POST" })
      .then(() => {
        toast("success", "Lumia has forgotten what it learned about you");
        setConfirming(false);
        setAttempt((n) => n + 1);
      })
      .catch((err: unknown) => toast("error", toErrorInfo(err).message))
      .finally(() => setResetting(false));
  };

  const view = load.status === "ready" ? load.view : null;

  return (
    <>
      <Modal open={open} title="What Lumia remembers" onClose={onClose} size="md">
        {load.status === "loading" ? (
          <div className={styles.stack} aria-busy="true">
            <Skeleton height={20} />
            <Skeleton height={20} width="70%" />
            <Skeleton height={20} width="85%" />
          </div>
        ) : null}
        {load.status === "error" ? (
          <ErrorState error={load.error} onRetry={() => setAttempt((n) => n + 1)} />
        ) : null}
        {view && view.sections.length === 0 ? (
          <EmptyState
            title="Nothing stored yet"
            message="Lumia starts with neutral explanations and learns from your quizzes and coding tasks."
          />
        ) : null}
        {view && view.sections.length > 0 ? (
          <div className={styles.stack}>
            {view.sections.map((section) => (
              <section key={section.title} className={styles.section}>
                <h3 className={styles.heading}>{section.title}</h3>
                <ul className={styles.list}>
                  {section.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            ))}
            {view.updatedAt ? (
              <p className={styles.updated}>
                Last updated {formatLocal(view.updatedAt, timezone, "date")}
              </p>
            ) : null}
            <div className={styles.actions}>
              <Button variant="danger" onClick={() => setConfirming(true)}>
                Reset what Lumia remembers
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={confirming}
        title="Reset what Lumia remembers?"
        message="This clears your learning profile and the summaries of your chats. Your chats, courses, progress and heatmap stay."
        confirmLabel="Reset"
        tone="danger"
        onConfirm={reset}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
