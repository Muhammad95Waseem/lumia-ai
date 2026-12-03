import { loadCourseLibrary } from "@/lib/courses/queries";
import { libraryStatus } from "@/lib/courses/status";
import { dateHeading } from "@/lib/dashboard/dates";
import { loadReminders, loadSubjects } from "@/lib/dashboard/queries";
import { countActive } from "@/lib/dashboard/reminders";
import { understoodCount } from "@/lib/dashboard/subjects";
import styles from "./dashboard.module.css";

/** Greeting and the three numerals of F-1. A numeral whose read failed is left out, never shown as 0. */
export async function DashboardHeader({ firstName, today }: { firstName: string; today: string }) {
  const [courses, reminders, subjects] = await Promise.allSettled([
    loadCourseLibrary(),
    loadReminders(),
    loadSubjects(),
  ]);
  const stats: { value: number; label: string }[] = [];
  if (courses.status === "fulfilled")
    stats.push({
      value: courses.value.filter((c) => libraryStatus(c) === "in_progress").length,
      label: "Courses in progress",
    });
  if (reminders.status === "fulfilled")
    stats.push({ value: countActive(reminders.value), label: "Active reminders" });
  if (subjects.status === "fulfilled")
    stats.push({
      value: subjects.value.reduce((sum, s) => sum + understoodCount(s.topics), 0),
      label: "Topics understood",
    });

  return (
    <header className={styles.greeting}>
      <div>
        <p className={styles.date}>{dateHeading(today)}</p>
        <h1 className={styles.hello}>Hello, {firstName}</h1>
      </div>
      {stats.length > 0 ? (
        <ul className={styles.stats} aria-label="Summary">
          {stats.map((stat) => (
            <li key={stat.label} className={styles.stat}>
              <span className={styles.statNumber}>{stat.value}</span>
              <span className={styles.statLabel}>{stat.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </header>
  );
}
