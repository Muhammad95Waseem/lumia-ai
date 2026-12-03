"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { IconChevronRight } from "@/components/ui/icons";
import type { CourseRow } from "@/lib/courses/types";
import { CourseListItem } from "./CourseListItem";
import styles from "./dashboard.module.css";

export function CoursesViewAll({ courses }: { courses: CourseRow[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        View all <IconChevronRight size={14} />
      </Button>
      <Modal open={open} title="All courses" onClose={() => setOpen(false)} size="lg">
        <div className={styles.overlayBody}>
          <ul className={styles.list}>
            {courses.map((course) => (
              <CourseListItem key={course.id} course={course} detailed />
            ))}
          </ul>
        </div>
      </Modal>
    </>
  );
}
