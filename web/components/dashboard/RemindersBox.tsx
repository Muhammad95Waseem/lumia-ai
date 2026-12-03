import type { Reminder } from "@/lib/dashboard/types";
import { relativeDue, formatDmy } from "@/lib/dashboard/dates";
import { nearestActive, reminderStatus } from "@/lib/dashboard/reminders";
import { AddReminderButton } from "./AddReminderButton";
import { BoxFrame } from "./BoxFrame";
import { OverdueChip, ReminderTypeChip } from "./ReminderTypeChip";
import { RemindersOverlay } from "./RemindersOverlay";
import styles from "./dashboard.module.css";

type Props = { reminders: Reminder[]; subjects: { id: string; name: string }[]; today: string };

/** DSH-R1, DSH-R2: the three nearest active reminders; overdue first. */
export function RemindersBox({ reminders, subjects, today }: Props) {
  const nearest = nearestActive(reminders, today);
  const names = new Map(subjects.map((subject) => [subject.id, subject.name]));
  return (
    <BoxFrame
      title="Upcoming Reminders"
      tone="dark"
      actions={
        reminders.length > 0 ? (
          <RemindersOverlay reminders={reminders} subjects={subjects} today={today} />
        ) : null
      }
    >
      {nearest.length === 0 ? (
        <div className={styles.empty}>
          <p>
            {reminders.length === 0
              ? "No reminders yet. Add a quiz, exam or assignment deadline."
              : "No active reminders. You’re all caught up."}
          </p>
          <AddReminderButton />
        </div>
      ) : (
        <ul className={styles.list}>
          {nearest.map((reminder) => {
            const overdue = reminderStatus(reminder, today) === "overdue";
            const subject = reminder.subjectId ? names.get(reminder.subjectId) : undefined;
            return (
              <li key={reminder.id} className={styles.rowReminder}>
                {overdue ? <OverdueChip /> : <ReminderTypeChip type={reminder.type} />}
                <div>
                  <p className={styles.rowTitle}>{reminder.title}</p>
                  {subject ? <p className={styles.rowSub}>{subject}</p> : null}
                </div>
                <span
                  className={`${styles.due} ${overdue ? styles.dueOverdue : ""}`}
                  title={formatDmy(reminder.deadline)}
                >
                  {relativeDue(reminder.deadline, today)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </BoxFrame>
  );
}
