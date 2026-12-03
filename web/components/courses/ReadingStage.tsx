"use client";
import { ErrorState } from "@/components/ui/ErrorState";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { useReadingProgress } from "@/lib/courses/useReadingProgress";
import { useCompletion } from "@/lib/courses/useCompletion";
import { gateMessage, progressionLabel } from "@/lib/courses/status";
import { ActivityTypeChip } from "./ActivityTypeChip";
import { CourseFooter } from "./CourseFooter";
import { useAdvance } from "./useAdvance";
import type { StageProps } from "./stageTypes";
import styles from "./CourseViewer.module.css";

export function ReadingStage({ view, ctx }: StageProps) {
  const reading = view.reading;
  const { ref, met } = useReadingProgress(view.id, reading?.scroll_position ?? null);
  const completion = useCompletion(ctx.courseId, view.id);
  const advance = useAdvance(ctx.courseId);
  const saving = completion.state.kind === "saving";

  async function onNext(): Promise<void> {
    // A repeated call on an already completed reading is idempotent and returns next_activity_id (SD7).
    const progress = await completion.run(null);
    if (progress) advance(progress);
  }

  if (!reading) return <ErrorState error={new Error("This reading has no content.")} />;
  const ready = view.completed || met;

  return (
    <>
      <section ref={ref} className={styles.card} tabIndex={0} aria-label={view.title}>
        <article className={styles.reading}>
          <ActivityTypeChip type="reading" />
          <h2 className={styles.activityTitle}>{view.title}</h2>
          <MarkdownView text={reading.markdown} />
        </article>
      </section>
      <CourseFooter
        stepText={ctx.stepText}
        percent={ctx.percent}
        hint={ready ? undefined : gateMessage("reading", null)}
        status={
          completion.state.kind === "saving"
            ? { kind: "saving" }
            : completion.state.kind === "failed"
              ? {
                  kind: "error",
                  message: completion.state.message,
                  onRetry: () => void completion.retry().then((p) => p && advance(p)),
                }
              : null
        }
        action={{
          label: progressionLabel("reading"),
          disabled: !ready || saving,
          loading: saving,
          onClick: () => void onNext(),
        }}
      />
    </>
  );
}
