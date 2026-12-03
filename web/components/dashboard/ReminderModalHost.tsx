"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { Segmented } from "@/components/ui/Segmented";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { ApiError, newIdempotencyKey } from "@/lib/api";
import { toast } from "@/lib/stores/ui";
import { createReminder, updateReminder } from "@/lib/dashboard/actions";
import { formatDmy, parseDmy } from "@/lib/dashboard/dates";
import { messageOf } from "@/lib/dashboard/messages";
import { useDashboardUi } from "@/lib/dashboard/store";
import { LIMITS } from "@/lib/dashboard/subjects";
import {
  fieldErrorsFrom,
  suggestTitle,
  validateReminder,
  type ReminderForm as FormValues,
} from "@/lib/dashboard/validation";
import type { Reminder, ReminderType } from "@/lib/dashboard/types";
import { DateField } from "./DateField";
import styles from "./dashboard.module.css";

type Props = { reminders: Reminder[]; subjects: { id: string; name: string }[]; today: string };
type FieldName = "assigned" | "deadline" | "subject" | "title";

const SERVER_FIELDS: Record<string, FieldName> = {
  assigned_date: "assigned",
  deadline: "deadline",
  subject_id: "subject",
  title: "title",
};

function isType(value: string): value is ReminderType {
  return value === "quiz" || value === "exam" || value === "assignment";
}

function ReminderFormBody({
  initial,
  editId,
  subjects,
  onDone,
}: {
  initial: FormValues;
  editId: string | null;
  subjects: Props["subjects"];
  onDone: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState<FormValues>(initial);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [serverErrors, setServerErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());
  const inFlight = useRef(false);
  const errors = validateReminder(form);

  const shown = (field: FieldName): string | null => {
    const local = errors[field];
    const visible =
      submitted ||
      touched[field] === true ||
      (field === "deadline" && local === "Deadline cannot be earlier than the assigned date.");
    return serverErrors[field] ?? (visible ? local : null);
  };
  const touch = (field: FieldName): void =>
    setTouched((previous) => ({ ...previous, [field]: true }));
  const change = (patch: Partial<FormValues>, field?: FieldName): void => {
    setForm((previous) => ({ ...previous, ...patch }));
    if (field) setServerErrors((previous) => ({ ...previous, [field]: undefined }));
  };

  async function submit(): Promise<void> {
    setSubmitted(true);
    const assigned = parseDmy(form.assigned);
    const deadline = parseDmy(form.deadline);
    if (!errors.valid || assigned === null || deadline === null || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setBanner(null);
    const body = {
      type: form.type,
      title: form.title.trim(),
      assigned_date: assigned,
      deadline,
      subject_id: form.subject === "other" ? null : form.subject,
    };
    try {
      if (editId === null) await createReminder(body, key.current);
      else await updateReminder(editId, body);
      toast("success", editId === null ? "Reminder added." : "Reminder saved.");
      onDone();
      router.refresh();
    } catch (error) {
      // The modal stays open and keeps every input (DSH-M2).
      if (error instanceof ApiError && error.status === 422) {
        const mapped: Partial<Record<FieldName, string>> = {};
        for (const [field, message] of Object.entries(fieldErrorsFrom(error.details))) {
          const name = SERVER_FIELDS[field];
          if (name) mapped[name] = message;
        }
        setServerErrors(mapped);
        if (Object.keys(mapped).length === 0) setBanner(error.message);
      } else {
        setBanner(messageOf(error, "Couldn’t save the reminder. Your input is kept. Try again."));
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Segmented
        aria-label="Reminder type"
        value={form.type}
        onChange={(value) => isType(value) && change({ type: value })}
        options={[
          { value: "quiz", label: "Quiz" },
          { value: "exam", label: "Exam" },
          { value: "assignment", label: "Assignment" },
        ]}
      />
      <div className={styles.formGrid}>
        <DateField
          label="Assigned date"
          value={form.assigned}
          onChange={(value) => change({ assigned: value }, "assigned")}
          onBlur={() => touch("assigned")}
          error={shown("assigned")}
        />
        <DateField
          label="Deadline"
          value={form.deadline}
          onChange={(value) => change({ deadline: value }, "deadline")}
          onBlur={() => touch("deadline")}
          error={shown("deadline")}
        />
      </div>
      <Field label="Subject" {...(shown("subject") ? { error: shown("subject") ?? "" } : {})}>
        <Select
          aria-label="Subject"
          value={form.subject}
          invalid={shown("subject") !== null}
          onChange={(value) => {
            const name = subjects.find((subject) => subject.id === value)?.name ?? null;
            change(
              {
                subject: value,
                ...(form.title.trim() === "" ? { title: suggestTitle(form.type, name) } : {}),
              },
              "subject",
            );
            touch("subject");
          }}
          options={[
            { value: "", label: "Which subject does it belong to?" },
            ...subjects.map((subject) => ({ value: subject.id, label: subject.name })),
            { value: "other", label: "Other" },
          ]}
        />
      </Field>
      <Field label="Title" {...(shown("title") ? { error: shown("title") ?? "" } : {})}>
        <TextInput
          value={form.title}
          maxLength={LIMITS.titleLength}
          placeholder="Title"
          invalid={shown("title") !== null}
          onChange={(event) => change({ title: event.target.value }, "title")}
          onBlur={() => touch("title")}
        />
      </Field>
      {banner ? (
        <p className={styles.formError} role="alert">
          {banner}
        </p>
      ) : null}
      <div className={styles.formFooter}>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="submit"
          loading={pending}
          disabled={!errors.valid || pending}
        >
          {editId === null ? "Add" : "Save"}
        </Button>
      </div>
    </form>
  );
}

/** One host for the Add and Edit Reminder modal of the whole Dashboard (DSH-M1…M5). State comes from the UI store. */
export function ReminderModalHost({ reminders, subjects, today }: Props) {
  const modal = useDashboardUi((state) => state.reminderModal);
  const close = useDashboardUi((state) => state.closeReminderModal);
  if (modal === null) return null;

  const editing =
    modal.mode === "edit" ? reminders.find((reminder) => reminder.id === modal.id) : undefined;
  if (modal.mode === "edit" && !editing) return null;

  const defaultDate = formatDmy(today);
  const initial: FormValues = editing
    ? {
        type: editing.type,
        assigned: formatDmy(editing.assignedDate),
        deadline: formatDmy(editing.deadline),
        subject: editing.subjectId ?? "other",
        title: editing.title,
      }
    : {
        type: "quiz",
        assigned: defaultDate,
        deadline: modal.mode === "add" && modal.deadline ? formatDmy(modal.deadline) : defaultDate,
        subject: "",
        title: "",
      };

  return (
    <Modal open title={editing ? "Edit Reminder" : "Add Reminder"} onClose={close} size="md">
      <ReminderFormBody
        key={editing?.id ?? "new"}
        initial={initial}
        editId={editing?.id ?? null}
        subjects={subjects}
        onDone={close}
      />
    </Modal>
  );
}
