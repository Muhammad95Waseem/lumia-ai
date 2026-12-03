"use client";
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/stores/ui";
import { nextDestination } from "@/lib/courses/navigation";
import type { CourseProgress } from "@/lib/courses/types";

/** Moves on after a confirmed completion. Never called before the server answered. */
export function useAdvance(courseId: string): (progress: CourseProgress) => void {
  const router = useRouter();
  return useCallback(
    (progress: CourseProgress) => {
      const destination = nextDestination(courseId, progress);
      if (destination.notice) toast(destination.notice.kind, destination.notice.message);
      router.push(destination.href);
    },
    [courseId, router],
  );
}
