"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Chip } from "@/components/ui/Chip";
import { Checkbox } from "@/components/ui/Checkbox";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IconButton } from "@/components/ui/IconButton";
import { IconCheck, IconEdit, IconTrash } from "@/components/ui/icons";
import { toast } from "@/lib/stores/ui";
import { deleteReminder, updateReminder } from "@/lib/dashboard/actions";
import { formatDmy } from "@/lib/dashboard/dates";
import { messageOf } from "@/lib/dashboard/messages";
import { reminderStatus } from "@/lib/dashboard/reminders";
import { useDashboardUi } from "@/lib/dashboard/store";
import type { Reminder } from "@/lib/dashboard/types";
import { OverdueChip, ReminderTypeChip } from "./ReminderTypeChip";
import styles from "./dashboard.module.css";

type Props = {
  reminder: Reminder;
  subjectName: string | null;
  today: string;
  onBeforeEdit?: () => void;
};

/** One reminder with Mark complete, Edit and Delete (DSH-R3, DSH-K3, DSH-M4). */
export function ReminderItem({ reminder, subjectName, today, onBeforeEdit }: Props) {
  const router = useRouter();
  const openEdit = useDashboardUi((state) => state.openEditReminder);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const status = reminderStatus(reminder, today);

  async function run(action: () => Promise<unknown>, success?: string): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
      if (success) toast("success", success);
      router.refresh();
      return true;
    } catch (error) {
      toast("error", messageOf(error));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <li className={styles.reminderItem}>
      <div className={styles.reminderMain}>
        <div className={styles.topicLine}>
          <ReminderTypeChip type={reminder.type} />
          {status === "overdue" ? (
            <OverdueChip />
          ) : status === "completed" ? (
            <Chip tone="success">
              <span className={styles.chipLine}>
                <IconCheck size={14} /> Completed
              </span>
            </Chip>
          ) : (
            <Chip tone="neutral">Upcoming</Chip>
          )}
        </div>
        <p className={styles.rowTitle}>{reminder.title}</p>
        <p className={styles.rowSub}>
          {subjectName ?? "Other"} · Assigned {formatDmy(reminder.assignedDate)} · Deadline{" "}
          {formatDmy(reminder.deadline)}
        </p>
      </div>
      <div className={styles.reminderTools}>
        <Checkbox
          checked={reminder.completed}
          onChange={(checked) =>
            void run(() => updateReminder(reminder.id, { completed: checked }))
          }
          label="Mark complete"
        />
        <IconButton
          label={`Edit ${reminder.title}`}
          icon={<IconEdit size={16} />}
          variant="ghost"
          disabled={busy}
          onClick={() => {
            onBeforeEdit?.();
            openEdit(reminder.id);
          }}
        />
        <IconButton
          label={`Delete ${reminder.title}`}
          icon={<IconTrash size={16} />}
          variant="ghost"
          disabled={busy}
          onClick={() => setConfirmOpen(true)}
        />
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Delete this reminder?"
        message={`“${reminder.title}” will be deleted. Its subject is not affected.`}
        confirmLabel="Delete reminder"
        tone="danger"
        onConfirm={() =>
          void run(() => deleteReminder(reminder.id), "Reminder deleted.").then(
            (done) => done && setConfirmOpen(false),
          )
        }
        onCancel={() => setConfirmOpen(false)}
      />
    </li>
  );
}
