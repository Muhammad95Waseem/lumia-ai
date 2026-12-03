import { loadCourseLibrary } from "@/lib/courses/queries";
import {
  loadEvidence,
  loadMatchingState,
  loadReminders,
  loadSubjects,
} from "@/lib/dashboard/queries";
import { BoxError } from "./BoxState";
import { CalendarBox } from "./CalendarBox";
import { CoursesBox } from "./CoursesBox";
import { ReminderModalHost } from "./ReminderModalHost";
import { RemindersBox } from "./RemindersBox";
import { SubjectsPanel } from "./SubjectsPanel";

// Each box loads on its own, so one failed read shows an error inside that box only (UX-3).
export async function CoursesSection() {
  try {
    return <CoursesBox courses={await loadCourseLibrary()} />;
  } catch {
    return <BoxError title="Courses" />;
  }
}

export async function CalendarSection({ today }: { today: string }) {
  try {
    const [reminders, subjects] = await Promise.all([loadReminders(), loadSubjects()]);
    return (
      <CalendarBox
        reminders={reminders}
        subjects={subjects.map((s) => ({ id: s.id, name: s.name }))}
        today={today}
      />
    );
  } catch {
    return <BoxError title="Calendar" />;
  }
}

export async function RemindersSection({ today }: { today: string }) {
  try {
    const [reminders, subjects] = await Promise.all([loadReminders(), loadSubjects()]);
    return (
      <RemindersBox
        reminders={reminders}
        subjects={subjects.map((s) => ({ id: s.id, name: s.name }))}
        today={today}
      />
    );
  } catch {
    return <BoxError title="Upcoming Reminders" tone="dark" />;
  }
}

export async function SubjectsSection({ timezone }: { timezone: string }) {
  try {
    const [subjects, evidence, matching] = await Promise.all([
      loadSubjects(),
      loadEvidence(),
      loadMatchingState(),
    ]);
    return (
      <SubjectsPanel
        subjects={subjects}
        evidence={evidence}
        matching={matching}
        timezone={timezone}
      />
    );
  } catch {
    return <BoxError title="Academic Subjects" />;
  }
}

/** The single Add/Edit Reminder modal; it needs the reminders only to prefill an edit. */
export async function ReminderHostSection({ today }: { today: string }) {
  try {
    const [reminders, subjects] = await Promise.all([loadReminders(), loadSubjects()]);
    return (
      <ReminderModalHost
        reminders={reminders}
        subjects={subjects.map((s) => ({ id: s.id, name: s.name }))}
        today={today}
      />
    );
  } catch {
    return null;
  }
}
