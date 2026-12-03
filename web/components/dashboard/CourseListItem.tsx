import { Chip } from "@/components/ui/Chip";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { ROUTES } from "@/lib/routes";
import { generatingLabel, libraryStatus, primaryAction, statusLabel } from "@/lib/courses/status";
import type { CourseRow } from "@/lib/courses/types";
import { DeleteCourseButton } from "@/components/courses/DeleteCourseButton";
import { LinkButton } from "@/components/courses/LinkButton";
import styles from "./dashboard.module.css";

/** One course row of the Dashboard box and its View All overlay (DSH-C1, DSH-C2). Progress is the server value. */
export function CourseListItem({ course, detailed }: { course: CourseRow; detailed: boolean }) {
  const status = libraryStatus(course);
  const canOpen = primaryAction(course) !== null;
  return (
    <li className={styles.item}>
      <div className={styles.itemTop}>
        <h3 className={styles.itemTitle}>{course.title}</h3>
        {status === "generating" || status === "failed" || detailed ? (
          <Chip
            tone={status === "failed" ? "danger" : status === "completed" ? "success" : "neutral"}
          >
            {statusLabel(status)}
          </Chip>
        ) : (
          <span className={styles.due}>{course.percentComplete}%</span>
        )}
      </div>
      {detailed && course.description !== "" ? (
        <p className={styles.itemMeta}>{course.description}</p>
      ) : null}
      {status === "generating" ? (
        <p className={styles.itemMeta}>
          {generatingLabel(course.modulesReady, course.modulesTotal)}
        </p>
      ) : status === "failed" ? null : (
        <ProgressBar
          value={course.percentComplete}
          label={`${course.title}: ${course.percentComplete}% complete`}
        />
      )}
      <div className={styles.itemActions}>
        <DeleteCourseButton
          courseId={course.id}
          title={course.title}
          generating={status === "generating"}
        />
        {canOpen ? (
          <LinkButton href={`${ROUTES.courses}/${course.id}`} size="sm">
            {status === "completed" ? "Open" : "Resume"}
          </LinkButton>
        ) : null}
      </div>
    </li>
  );
}
