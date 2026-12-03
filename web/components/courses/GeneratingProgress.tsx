"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { useJobPolling } from "@/lib/courses/useJobPolling";
import { generatingLabel, isTerminalJob, stageLabel } from "@/lib/courses/status";
import { DeleteCourseDialog } from "./DeleteCourseDialog";
import styles from "./CourseCard.module.css";

type Props = {
  courseId: string;
  title: string;
  jobId: string | null;
  modulesReady: number | null;
  modulesTotal: number | null;
};

/** In-progress generation (PRD 6.6.1): polls the job, shows stage and step, refreshes the page when it changes. */
export function GeneratingProgress({ courseId, title, jobId, modulesReady, modulesTotal }: Props) {
  const router = useRouter();
  const [cancelOpen, setCancelOpen] = useState(false);
  const lastStep = useRef<number | null>(null);

  const job = useJobPolling(jobId, (next) => {
    const step = next.progress.step;
    if (isTerminalJob(next.status) || (lastStep.current !== null && lastStep.current !== step))
      router.refresh();
    lastStep.current = step;
  });

  const total = job?.progress.total_steps ?? 0;
  const step = job?.progress.step ?? 0;
  const fraction = total > 0 ? Math.min(100, Math.round((step / total) * 100)) : 0;

  return (
    <div className={styles.generating}>
      <p className={styles.caption} aria-live="polite">
        {generatingLabel(modulesReady, modulesTotal)}… {stageLabel(job?.progress.stage)}
        {total > 0 ? ` · step ${step} of ${total}` : ""}
      </p>
      <div
        className={`${styles.bar} ${styles.barHatch}`}
        role="progressbar"
        aria-label={`Generating ${title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction}
      >
        <div className={styles.barFill} style={{ width: `${fraction}%` }} />
      </div>
      <Button variant="ghost" size="sm" onClick={() => setCancelOpen(true)}>
        Cancel generation
      </Button>
      <DeleteCourseDialog
        open={cancelOpen}
        courseId={courseId}
        title={title}
        generating
        onClose={() => setCancelOpen(false)}
      />
    </div>
  );
}
