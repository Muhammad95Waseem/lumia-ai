"use client";
import dynamic from "next/dynamic";
import { ErrorState } from "@/components/ui/ErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useCompletion } from "@/lib/courses/useCompletion";
import { gateMessage, progressionLabel } from "@/lib/courses/status";
import { CourseFooter } from "./CourseFooter";
import { useAdvance } from "./useAdvance";
import type { StageProps } from "./stageTypes";
import styles from "./CourseViewer.module.css";

// The editor is heavy, so it loads on demand (TD §6.2 rule 4).
const SandboxWorkspace = dynamic(
  () => import("@/components/sandbox/SandboxWorkspace").then((module) => module.SandboxWorkspace),
  { ssr: false, loading: () => <Skeleton height={480} radius={24} /> },
);

export function CodingStage({ view, ctx }: StageProps) {
  const completion = useCompletion(ctx.courseId, view.id);
  const advance = useAdvance(ctx.courseId);
  const saved = completion.state.kind === "saved" ? completion.state.progress : null;
  const confirmed = view.completed || saved !== null;
  const saving = completion.state.kind === "saving";
  const task = view.coding;

  async function onContinue(): Promise<void> {
    const progress = saved ?? (await completion.run(null)); // revisit: idempotent complete returns next_activity_id
    if (progress) advance(progress);
  }

  if (!task) return <ErrorState error={new Error("This coding task has no content.")} />;

  return (
    <>
      <section className={`${styles.card} ${styles.embedded}`} aria-label={view.title}>
        <SandboxWorkspace
          task={task}
          mode="course"
          {...(view.draft !== null ? { initialSource: view.draft } : {})}
          course={{ courseId: ctx.courseId, activityId: view.id }}
          onPassed={(result) => {
            if (!confirmed && result.verdict === "passed") void completion.run(result.attempt_id);
          }}
        />
      </section>
      <CourseFooter
        stepText={ctx.stepText}
        percent={ctx.percent}
        hint={confirmed ? undefined : gateMessage("coding", null)}
        status={
          completion.state.kind === "saving"
            ? { kind: "saving" }
            : completion.state.kind === "failed"
              ? {
                  kind: "error",
                  message: completion.state.message,
                  onRetry: () => void completion.retry(),
                }
              : null
        }
        action={{
          label: progressionLabel("coding"),
          disabled: !confirmed || saving,
          onClick: () => void onContinue(),
        }}
      />
    </>
  );
}
