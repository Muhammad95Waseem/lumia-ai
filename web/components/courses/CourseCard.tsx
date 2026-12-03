import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { ROUTES } from "@/lib/routes";
import {
  generationErrorMessage,
  libraryStatus,
  primaryAction,
  statusLabel,
  type LibraryStatus,
} from "@/lib/courses/status";
import type { CourseRow } from "@/lib/courses/types";
import { CourseMenu } from "./CourseMenu";
import { GeneratingProgress } from "./GeneratingProgress";
import { LinkButton } from "./LinkButton";
import styles from "./CourseCard.module.css";

const TONES: Record<LibraryStatus, "neutral" | "sun" | "success" | "danger"> = {
  not_started: "neutral",
  in_progress: "sun",
  completed: "success",
  generating: "sun",
  failed: "danger",
};

/** One card of the Course Library (W-13). Server component; only the menu and the polling bar are client leaves. */
export function CourseCard({ course }: { course: CourseRow }) {
  const status = libraryStatus(course);
  const action = primaryAction(course);
  const generating = status === "generating";
  const retryHref = `${ROUTES.chat}?mode=course&topic=${encodeURIComponent(course.topic)}`;

  return (
    <Card as="article" padding="md">
      <div className={styles.card}>
        <div className={styles.top}>
          <Chip tone={TONES[status]}>{statusLabel(status)}</Chip>
          <CourseMenu courseId={course.id} title={course.title} generating={generating} />
        </div>
        <h2 className={styles.title}>{course.title}</h2>
        {course.description !== "" ? (
          <p className={styles.description}>{course.description}</p>
        ) : null}

        {generating ? (
          <GeneratingProgress
            courseId={course.id}
            title={course.title}
            jobId={course.jobId}
            modulesReady={course.modulesReady}
            modulesTotal={course.modulesTotal}
          />
        ) : status === "failed" ? (
          <div className={styles.failed} role="alert">
            <p>{generationErrorMessage(course.errorCode)}</p>
            {course.errorCode ? (
              <p className={styles.code}>Error code: {course.errorCode}</p>
            ) : null}
          </div>
        ) : (
          <>
            <ProgressBar value={course.percentComplete} label={`${course.title} progress`} />
            <p className={styles.caption}>
              {course.stepsDone} of {course.requiredCount} steps · {course.percentComplete}%
            </p>
          </>
        )}

        <div className={styles.actions}>
          {action !== null ? (
            <LinkButton
              href={`${ROUTES.courses}/${course.id}`}
              variant={status === "completed" ? "secondary" : "primary"}
            >
              {action}
            </LinkButton>
          ) : status === "failed" ? (
            <LinkButton href={retryHref} variant="secondary">
              Try again in Chat
            </LinkButton>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
