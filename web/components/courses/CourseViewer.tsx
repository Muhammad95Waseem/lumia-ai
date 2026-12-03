"use client";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui/ErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useOpenActivity } from "@/lib/courses/useOpenActivity";
import { useJobPolling } from "@/lib/courses/useJobPolling";
import { isTerminalJob } from "@/lib/courses/status";
import { ROUTES } from "@/lib/routes";
import { toast } from "@/lib/stores/ui";
import type { OutlineActivity } from "@/lib/courses/types";
import { CodingStage } from "./CodingStage";
import { CourseFooter } from "./CourseFooter";
import { CourseHeader } from "./CourseHeader";
import { LockedNotice } from "./LockedNotice";
import { QuizStage } from "./QuizStage";
import { ReadingStage } from "./ReadingStage";
import type { StageContext } from "./stageTypes";
import styles from "./CourseViewer.module.css";

type Props = {
  courseId: string;
  courseTitle: string;
  moduleCaption: string;
  activity: OutlineActivity;
  stepNumber: number;
  stepTotal: number;
  percent: number; // read from courses.percent_complete, never computed here
  blockedBy: string | null;
  jobId: string | null;
  redirectOnLock: boolean; // the student asked for a specific step through the URL (CRS-9)
};

/** The learning interface (CRS-7…13). One activity at a time; the page remounts it per activity through `key`. */
export function CourseViewer(props: Props) {
  const { courseId, activity } = props;
  const router = useRouter();
  const pending = activity.contentState === "pending";
  const { state, reload } = useOpenActivity(
    courseId,
    activity.id,
    pending,
    props.redirectOnLock
      ? () => {
          // CRS-9: a direct URL to a later step returns the student to the current step, with an explanation.
          toast(
            "info",
            `${props.blockedBy ? `Complete “${props.blockedBy}” first.` : "Finish the earlier steps first."} Taking you to your current step.`,
          );
          router.replace(`${ROUTES.courses}/${courseId}`);
        }
      : undefined,
  );
  useJobPolling(pending ? props.jobId : null, (job) => {
    if (isTerminalJob(job.status) || job.progress.step > 0) router.refresh();
  });

  const ctx: StageContext = {
    courseId,
    activity,
    stepText: `Step ${props.stepNumber} of ${props.stepTotal}`,
    percent: props.percent,
  };

  const frame = (body: ReactNode) => (
    <>
      <section className={styles.card} aria-busy={state.kind === "loading"}>
        {body}
      </section>
      <CourseFooter stepText={ctx.stepText} percent={ctx.percent} action={null} />
    </>
  );

  let content: ReactNode;
  switch (state.kind) {
    case "loading":
      content = frame(<Skeleton height={320} radius={24} />);
      break;
    case "pending":
      content = frame(
        <div className={styles.notice} role="status">
          <h2 className={styles.noticeTitle}>This step is still being generated</h2>
          <p className={styles.noticeText}>
            It opens as soon as it is ready. You can leave this page; generation continues.
          </p>
        </div>,
      );
      break;
    case "locked":
      content = frame(<LockedNotice courseId={courseId} blockedBy={props.blockedBy} />);
      break;
    case "error":
      content = frame(<ErrorState error={state.error} onRetry={reload} />);
      break;
    case "ready":
      content =
        state.view.type === "reading" ? (
          <ReadingStage view={state.view} ctx={ctx} />
        ) : state.view.type === "coding" ? (
          <CodingStage view={state.view} ctx={ctx} />
        ) : (
          <QuizStage view={state.view} ctx={ctx} />
        );
      break;
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }

  return (
    <div className={styles.page}>
      <CourseHeader
        courseId={courseId}
        courseTitle={props.courseTitle}
        moduleCaption={props.moduleCaption}
      />
      {content}
    </div>
  );
}
