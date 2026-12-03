import { EmptyState } from "@/components/ui/EmptyState";
import { ROUTES } from "@/lib/routes";
import type { CourseRow } from "@/lib/courses/types";
import { CourseCard } from "./CourseCard";
import { LinkButton } from "./LinkButton";
import styles from "./CourseLibrary.module.css";

export function CourseLibrary({ courses }: { courses: CourseRow[] }) {
  if (courses.length === 0) {
    return (
      <EmptyState
        title="No courses yet"
        message="Turn on Course mode in the Chatbox and describe what you want to learn."
        action={
          <LinkButton href={`${ROUTES.chat}?mode=course`} variant="accent">
            Create a course in Chatbox
          </LinkButton>
        }
      />
    );
  }
  return (
    <ul className={styles.grid}>
      {courses.map((course) => (
        <li key={course.id} className={styles.cell}>
          <CourseCard course={course} />
        </li>
      ))}
    </ul>
  );
}
