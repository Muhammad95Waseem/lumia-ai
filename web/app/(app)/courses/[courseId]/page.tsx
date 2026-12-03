import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { CourseViewer } from "@/components/courses/CourseViewer";
import { GeneratingProgress } from "@/components/courses/GeneratingProgress";
import { getCourseOutline } from "@/lib/courses/queries";
import { activityStates, stepNumber } from "@/lib/courses/outline";
import { isUuid } from "@/lib/courses/ids";

export const metadata: Metadata = { title: "Course · Lumia AI" };

type PageProps = {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ activity?: string | string[] }>;
};

export default async function CoursePage({ params, searchParams }: PageProps) {
  const { courseId } = await params;
  const { activity: requested } = await searchParams;
  if (!isUuid(courseId)) notFound();
  const outline = await getCourseOutline(courseId);
  if (outline === null) notFound();

  const activities = outline.modules
    .flatMap((module) => module.activities)
    .sort((a, b) => a.position - b.position);
  if (activities.length === 0) {
    return (
      <>
        <PageHeader title={outline.title} subtitle="Your course is being prepared" />
        <GeneratingProgress
          courseId={outline.id}
          title={outline.title}
          jobId={outline.jobId}
          modulesReady={null}
          modulesTotal={null}
        />
      </>
    );
  }

  const states = activityStates(activities, outline.completedIds, outline.currentActivityId);
  const currentId =
    [...states.entries()].find(([, state]) => state.status === "current")?.[0] ?? null;
  const wanted = typeof requested === "string" ? requested : undefined;
  const target =
    activities.find((activity) => activity.id === wanted) ??
    activities.find((activity) => activity.id === currentId) ??
    activities[0];
  if (!target) notFound();

  const moduleIndex = outline.modules.findIndex((module) => module.id === target.moduleId);
  const targetModule = outline.modules[moduleIndex];
  const currentTitle = activities.find((activity) => activity.id === currentId)?.title ?? null;

  return (
    <CourseViewer
      key={target.id}
      courseId={outline.id}
      courseTitle={outline.title}
      moduleCaption={targetModule ? `Module ${moduleIndex + 1} · ${targetModule.title}` : "Module"}
      activity={target}
      stepNumber={stepNumber(activities, target.id)}
      stepTotal={activities.length}
      percent={outline.percentComplete}
      blockedBy={states.get(target.id)?.blockedBy ?? currentTitle}
      jobId={outline.jobId}
      redirectOnLock={wanted !== undefined && target.id !== currentId}
    />
  );
}
