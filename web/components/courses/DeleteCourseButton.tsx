"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { IconTrash } from "@/components/ui/icons";
import { DeleteCourseDialog } from "./DeleteCourseDialog";

/** Ghost "Delete" button used on the Dashboard course rows (DSH-C3). */
export function DeleteCourseButton({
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
      <Button
        variant="ghost"
        size="sm"
        leftIcon={<IconTrash size={16} />}
        onClick={() => setOpen(true)}
      >
        Delete
      </Button>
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
