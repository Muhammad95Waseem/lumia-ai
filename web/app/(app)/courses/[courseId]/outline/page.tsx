import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OutlineView } from "@/components/courses/OutlineView";
import { getCourseOutline } from "@/lib/courses/queries";
import { activityStates } from "@/lib/courses/outline";
import { isUuid } from "@/lib/courses/ids";

export const metadata: Metadata = { title: "Course outline · Lumia AI" };

export default async function OutlinePage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  if (!isUuid(courseId)) notFound();
  const outline = await getCourseOutline(courseId);
  if (outline === null) notFound();
  const activities = outline.modules.flatMap((module) => module.activities);
  // Opening the outline reads titles and statuses only; it never changes progress (CRS-13).
  const states = Object.fromEntries(
    activityStates(activities, outline.completedIds, outline.currentActivityId),
  );
  return <OutlineView outline={outline} states={states} />;
}
