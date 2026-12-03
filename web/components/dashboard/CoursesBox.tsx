import { ROUTES } from "@/lib/routes";
import type { CourseRow } from "@/lib/courses/types";
import { LinkButton } from "@/components/courses/LinkButton";
import { BoxFrame } from "./BoxFrame";
import { CourseListItem } from "./CourseListItem";
import { CoursesViewAll } from "./CoursesViewAll";
import styles from "./dashboard.module.css";

/** DSH-C1…C4: up to three courses, most recently opened first. */
export function CoursesBox({ courses }: { courses: CourseRow[] }) {
  return (
    <BoxFrame
      title="Courses"
      actions={courses.length > 0 ? <CoursesViewAll courses={courses} /> : null}
    >
      {courses.length === 0 ? (
        <div className={styles.empty}>
          <p>No courses yet. Turn on Course mode in the Chatbox to create one.</p>
          <LinkButton href={`${ROUTES.chat}?mode=course`} variant="accent" size="sm">
            Create a course in Chatbox
          </LinkButton>
        </div>
      ) : (
        <ul className={styles.list}>
          {courses.slice(0, 3).map((course) => (
            <CourseListItem key={course.id} course={course} detailed={false} />
          ))}
        </ul>
      )}
    </BoxFrame>
  );
}
