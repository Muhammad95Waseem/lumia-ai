import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { CourseLibrary } from "@/components/courses/CourseLibrary";
import { loadCourseLibrary } from "@/lib/courses/queries";

export const metadata: Metadata = { title: "Courses · Lumia AI" };

export default async function CoursesPage() {
  const courses = await loadCourseLibrary();
  return (
    <>
      <PageHeader title="Courses" subtitle="Generated in the Chatbox with Course mode on" />
      <CourseLibrary courses={courses} />
    </>
  );
}
