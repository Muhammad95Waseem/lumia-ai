import { List } from "lucide-react";
import { ROUTES } from "@/lib/routes";
import { LinkButton } from "./LinkButton";
import styles from "./CourseViewer.module.css";

export function CourseHeader({
  courseId,
  courseTitle,
  moduleCaption,
}: {
  courseId: string;
  courseTitle: string;
  moduleCaption: string;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.headerText}>
        <p className={styles.moduleCaption}>{moduleCaption}</p>
        <h1 className={styles.courseTitle}>{courseTitle}</h1>
      </div>
      <LinkButton
        href={`${ROUTES.courses}/${courseId}/outline`}
        variant="secondary"
        leftIcon={<List size={16} aria-hidden />}
      >
        Outline
      </LinkButton>
    </header>
  );
}
