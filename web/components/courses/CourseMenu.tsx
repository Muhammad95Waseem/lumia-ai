"use client";
import { useState } from "react";
import { IconTrash } from "@/components/ui/icons";
import { OverflowMenu } from "./OverflowMenu";
import { DeleteCourseDialog } from "./DeleteCourseDialog";

/** Overflow menu of a library card (PRD 6.6.2: delete with confirmation). */
export function CourseMenu({
  courseId,
  title,
  generating,
}: {
  courseId: string;
  title: string;
  generating: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <OverflowMenu
        label={`More actions for ${title}`}
        items={[
          {
            label: "Delete course",
            icon: <IconTrash size={16} />,
            danger: true,
            onSelect: () => setOpen(true),
          },
        ]}
      />
      <DeleteCourseDialog
        open={open}
        courseId={courseId}
        title={title}
        generating={generating}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
