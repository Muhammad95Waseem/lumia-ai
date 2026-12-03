"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { fetchCourseJob } from "./jobs";

export type CourseJobInfo = { jobId: string | null; state: string | null };

// A card from the page already carries the job; a card that was just generated in this tab has to look it up (SD3).
export function useCourseJob(
  courseId: string | null,
  initial: CourseJobInfo | null,
): CourseJobInfo | null {
  const [fetched, setFetched] = useState<CourseJobInfo | null>(null);
  useEffect(() => {
    if (!courseId || initial) return undefined;
    let cancelled = false;
    fetchCourseJob(createClient(), courseId)
      .then((info) => {
        if (!cancelled) setFetched(info);
      })
      .catch(() => undefined); // the card then simply offers its link
    return () => {
      cancelled = true;
    };
  }, [courseId, initial]);
  return initial ?? fetched;
}
