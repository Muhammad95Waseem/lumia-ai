import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/Skeleton";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import {
  CalendarSection,
  CoursesSection,
  ReminderHostSection,
  RemindersSection,
  SubjectsSection,
} from "@/components/dashboard/sections";
import { requireUser } from "@/lib/session";
import { todayIn } from "@/lib/dashboard/dates";
import styles from "@/components/dashboard/dashboard.module.css";

export const metadata: Metadata = { title: "Dashboard · Lumia AI" };

export default async function DashboardPage() {
  const user = await requireUser();
  const today = todayIn(user.timezone); // the user's local date; reminder dates are compared without conversion
  const box = <Skeleton height={300} radius={28} />;
  return (
    <div className={styles.page}>
      <Suspense fallback={<Skeleton height={72} radius={20} />}>
        <DashboardHeader firstName={user.firstName} today={today} />
      </Suspense>
      <div className={styles.grid}>
        <div className={`${styles.area} ${styles.areaCourses}`}>
          <Suspense fallback={box}>
            <CoursesSection />
          </Suspense>
        </div>
        <div className={`${styles.area} ${styles.areaCalendar}`}>
          <Suspense fallback={box}>
            <CalendarSection today={today} />
          </Suspense>
        </div>
        <div className={`${styles.area} ${styles.areaReminders}`}>
          <Suspense fallback={box}>
            <RemindersSection today={today} />
          </Suspense>
        </div>
        <div className={`${styles.area} ${styles.areaSubjects}`}>
          <Suspense fallback={box}>
            <SubjectsSection timezone={user.timezone} />
          </Suspense>
        </div>
      </div>
      <Suspense fallback={null}>
        <ReminderHostSection today={today} />
      </Suspense>
    </div>
  );
}
