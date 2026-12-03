"use client";
import { useRef } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ApiError } from "@/lib/api";
import { toast } from "@/lib/stores/ui";
import { deleteCourse } from "@/lib/courses/api";

type Props = {
  open: boolean;
  courseId: string;
  title: string;
  generating: boolean;
  onClose: () => void;
};

/** Confirmed delete of a course (DELETE /v1/courses/{id}); on a generating course it also cancels the generation. */
export function DeleteCourseDialog({ open, courseId, title, generating, onClose }: Props) {
  const router = useRouter();
  const inFlight = useRef(false);

  async function confirm(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await deleteCourse(courseId);
      toast("success", generating ? "Generation cancelled and course deleted." : "Course deleted.");
      onClose();
      router.refresh();
    } catch (error) {
      toast(
        "error",
        error instanceof ApiError ? error.message : "Couldn’t delete the course. Try again.",
      );
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <ConfirmDialog
      open={open}
      title={generating ? "Cancel generation and delete?" : "Delete this course?"}
      message={
        generating
          ? `“${title}” is still being generated. Cancelling deletes it. Your chats, subjects and reminders are not affected.`
          : `“${title}” and your progress in it will be deleted. Your chats, subjects and reminders are not affected.`
      }
      confirmLabel={generating ? "Cancel and delete" : "Delete course"}
      tone="danger"
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
