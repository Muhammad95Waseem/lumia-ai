import { FileText, GraduationCap } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import { IconQuiz, IconWarning } from "@/components/ui/icons";
import type { ReminderType } from "@/lib/dashboard/types";
import styles from "./dashboard.module.css";

const LABELS: Record<ReminderType, string> = {
  assignment: "Assignment",
  quiz: "Quiz",
  exam: "Exam",
};

export function reminderTypeLabel(type: ReminderType): string {
  return LABELS[type];
}

/** Type chip with icon and text (DSH-R1). */
export function ReminderTypeChip({ type }: { type: ReminderType }) {
  return (
    <Chip tone="neutral">
      <span className={styles.chipLine}>
        {type === "quiz" ? (
          <IconQuiz size={14} />
        ) : type === "exam" ? (
          <GraduationCap size={14} aria-hidden />
        ) : (
          <FileText size={14} aria-hidden />
        )}
        {LABELS[type]}
      </span>
    </Chip>
  );
}

export function OverdueChip() {
  return (
    <Chip tone="danger">
      <span className={styles.chipLine}>
        <IconWarning size={14} /> Overdue
      </span>
    </Chip>
  );
}
