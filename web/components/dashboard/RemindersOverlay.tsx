"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { IconChevronRight } from "@/components/ui/icons";
import { filterReminders, groupReminders, OTHER_SUBJECT } from "@/lib/dashboard/reminders";
import type { Reminder, ReminderFilters } from "@/lib/dashboard/types";
import { ReminderItem } from "./ReminderItem";
import styles from "./dashboard.module.css";

type Props = { reminders: Reminder[]; subjects: { id: string; name: string }[]; today: string };

const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "quiz", label: "Quiz" },
  { value: "exam", label: "Exam" },
  { value: "assignment", label: "Assignment" },
];

/** DSH-R3: all reminders grouped Overdue / Upcoming / Completed, with filters and search. */
export function RemindersOverlay({ reminders, subjects, today }: Props) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState<ReminderFilters>({
    subject: "all",
    type: "all",
    search: "",
  });
  const names = new Map(subjects.map((subject) => [subject.id, subject.name]));
  const groups = groupReminders(filterReminders(reminders, filters), today);
  const total = groups.overdue.length + groups.upcoming.length + groups.completed.length;
  const sections: { key: string; title: string; items: Reminder[] }[] = [
    { key: "overdue", title: "Overdue", items: groups.overdue },
    { key: "upcoming", title: "Upcoming", items: groups.upcoming },
    { key: "completed", title: "Completed", items: groups.completed },
  ];

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        View all <IconChevronRight size={14} />
      </Button>
      <Modal open={open} title="All reminders" onClose={() => setOpen(false)} size="lg">
        <div className={styles.overlayBody}>
          <div className={styles.toolbar}>
            <Select
              aria-label="Filter by subject"
              value={filters.subject}
              onChange={(value) => setFilters((previous) => ({ ...previous, subject: value }))}
              options={[
                { value: "all", label: "All subjects" },
                { value: OTHER_SUBJECT, label: "Other" },
                ...subjects.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
            <Select
              aria-label="Filter by type"
              value={filters.type}
              onChange={(value) =>
                setFilters((previous) => ({
                  ...previous,
                  type:
                    value === "quiz" || value === "exam" || value === "assignment" ? value : "all",
                }))
              }
              options={TYPE_OPTIONS}
            />
            <TextInput
              type="search"
              aria-label="Search reminders"
              placeholder="Search by title"
              value={filters.search}
              onChange={(event) =>
                setFilters((previous) => ({ ...previous, search: event.target.value }))
              }
            />
          </div>
          {total === 0 ? (
            <p className={styles.hintText}>No reminders match these filters.</p>
          ) : null}
          {sections.map((section) =>
            section.items.length === 0 ? null : (
              <section key={section.key} aria-label={`${section.title} reminders`}>
                <h3 className={styles.groupTitle}>
                  {section.title} ({section.items.length})
                </h3>
                <ul className={styles.list}>
                  {section.items.map((reminder) => (
                    <ReminderItem
                      key={reminder.id}
                      reminder={reminder}
                      subjectName={
                        reminder.subjectId ? (names.get(reminder.subjectId) ?? null) : null
                      }
                      today={today}
                      onBeforeEdit={() => setOpen(false)}
                    />
                  ))}
                </ul>
              </section>
            ),
          )}
        </div>
      </Modal>
    </>
  );
}
