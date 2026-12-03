"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { LimitNotice } from "@/components/ui/LimitNotice";
import { IconCheck, IconRefresh } from "@/components/ui/icons";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { LinkButton } from "@/components/courses/LinkButton";
import { BoxFrame } from "@/components/dashboard/BoxFrame";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { ApiError, api } from "@/lib/api";
import type { components } from "@/lib/api-types";
import { toast } from "@/lib/stores/ui";
import { relativeUpdated } from "@/lib/dashboard/dates";
import { messageOf } from "@/lib/dashboard/messages";
import { insightAction, refreshMessage, splitInsight } from "@/lib/analysis/insights";
import type { InsightFeedback, InsightRow } from "@/lib/analysis/types";
import { ROUTES } from "@/lib/routes";
import styles from "./analysis.module.css";

type Refresh = components["schemas"]["RefreshInsightResponse"];
type Notice = { kind: "info" | "error"; text: string } | null;

function InsightBody({ insight }: { insight: InsightRow }) {
  const [feedback, setFeedback] = useState<InsightFeedback | null>(insight.feedback);
  const [sending, setSending] = useState(false);
  const paragraphs = splitInsight(insight.text);
  const action = insightAction(insight.action, insight.evidenceRef);

  async function send(value: InsightFeedback): Promise<void> {
    if (sending || value === feedback) return;
    setSending(true);
    try {
      await api<unknown>(`/v1/insights/${insight.id}/feedback`, {
        method: "POST",
        body: { feedback: value },
      });
      setFeedback(value); // shown only after the server accepted it
    } catch (error) {
      toast("error", messageOf(error, "Couldn’t save your feedback. Try again."));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={styles.insightBody}>
      <div className={styles.insightMain}>
        <MarkdownView text={paragraphs[0] ?? insight.text} />
      </div>
      {paragraphs[1] ? (
        <div className={styles.insightSub}>
          <MarkdownView text={paragraphs[1]} />
        </div>
      ) : null}
      <div className={styles.insightFoot}>
        {action ? (
          <LinkButton href={action.href} variant="secondary">
            {action.label}
          </LinkButton>
        ) : (
          <span />
        )}
        <div className={styles.actionsRow} role="group" aria-label="Was this insight helpful?">
          <Button
            variant="secondary"
            size="sm"
            disabled={sending}
            leftIcon={
              feedback === "helpful" ? <IconCheck size={14} /> : <ThumbsUp size={14} aria-hidden />
            }
            onClick={() => void send("helpful")}
          >
            Helpful
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={sending}
            leftIcon={
              feedback === "not_helpful" ? (
                <IconCheck size={14} />
              ) : (
                <ThumbsDown size={14} aria-hidden />
              )
            }
            onClick={() => void send("not_helpful")}
          >
            Not helpful
          </Button>
        </div>
      </div>
      {feedback ? (
        <p className={styles.status} role="status">
          Thanks for the feedback.
        </p>
      ) : null}
    </div>
  );
}

/** ANL-T1…T5: the latest insight, a manual refresh with its reason, a limit notice and feedback. */
export function TutorInsightsCard({
  insight,
  today,
}: {
  insight: InsightRow | null;
  today: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [limit, setLimit] = useState<ApiError | null>(null);

  async function refresh(): Promise<void> {
    if (pending) return;
    setPending(true);
    setNotice(null);
    setLimit(null);
    try {
      const result = await api<Refresh>("/v1/insights/refresh", { method: "POST" });
      const message = refreshMessage(result.reason);
      if (message) setNotice({ kind: "info", text: message });
      else {
        toast("success", "Insight updated.");
        router.refresh();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) setLimit(error);
      else
        setNotice({
          kind: "error",
          text: messageOf(error, "Couldn’t refresh your insight. Try again."),
        });
    } finally {
      setPending(false);
    }
  }

  return (
    <BoxFrame
      title="Tutor Insights"
      tone="dark"
      actions={
        <>
          {insight ? (
            <span className={styles.status}>
              Updated {relativeUpdated(insight.localDate, today)}
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            loading={pending}
            leftIcon={<IconRefresh size={14} />}
            onClick={() => void refresh()}
          >
            Refresh
          </Button>
        </>
      }
    >
      {insight ? (
        <InsightBody key={insight.id} insight={insight} />
      ) : (
        <div className={styles.insightBody}>
          <p className={styles.insightMain}>Do a few activities to unlock insights.</p>
          <div className={styles.actionsRow}>
            <LinkButton href={ROUTES.quiz} variant="secondary">
              Open Quiz
            </LinkButton>
            <LinkButton href={ROUTES.sandbox} variant="secondary">
              Open Sandbox
            </LinkButton>
          </div>
        </div>
      )}
      <div aria-live="polite">
        {limit ? <LimitNotice error={limit} /> : null}
        {notice ? (
          <p className={`${styles.status} ${notice.kind === "error" ? styles.statusError : ""}`}>
            {notice.text}
          </p>
        ) : null}
      </div>
    </BoxFrame>
  );
}
