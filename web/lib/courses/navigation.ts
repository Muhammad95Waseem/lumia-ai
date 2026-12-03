import type { CourseProgress } from "./types";

export type Destination = {
  href: string;
  notice: { kind: "success" | "info"; message: string } | null;
};

/** Where to go after the server confirmed a completion (CRS-8, CRS-9). Uses only server values. */
export function nextDestination(courseId: string, progress: CourseProgress): Destination {
  if (progress.next_activity_id) {
    return { href: `/courses/${courseId}?activity=${progress.next_activity_id}`, notice: null };
  }
  if (progress.status === "completed") {
    return { href: "/courses", notice: { kind: "success", message: "Course completed." } };
  }
  return {
    href: `/courses/${courseId}/outline`,
    notice: { kind: "info", message: "The next module is still being generated." },
  };
}
