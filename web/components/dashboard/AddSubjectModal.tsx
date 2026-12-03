"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/TextInput";
import { ApiError, newIdempotencyKey } from "@/lib/api";
import { createSubject } from "@/lib/dashboard/actions";
import { fieldErrorsFrom } from "@/lib/dashboard/validation";
import { LIMITS, validateSubjectForm, withTrailingEmpty } from "@/lib/dashboard/subjects";
import { useAsyncAction } from "./useAsyncAction";
import styles from "./dashboard.module.css";

type Props = { open: boolean; onClose: () => void; existingNames: string[]; subjectCount: number };

function Body({ onClose, existingNames, subjectCount }: Omit<Props, "open">) {
  const [name, setName] = useState("");
  const [topics, setTopics] = useState<string[]>([""]);
  const [nameTouched, setNameTouched] = useState(false);
  const [serverName, setServerName] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());
  const formRef = useRef<HTMLFormElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const { busy, error, run } = useAsyncAction();
  const errors = validateSubjectForm({ name, topics, existingNames, subjectCount });

  // Moves focus into the row that was just added.
  useEffect(() => {
    if (pendingFocus.current !== null) {
      focusRow(pendingFocus.current);
      pendingFocus.current = null;
    }
  }, [topics.length]);

  const focusRow = (index: number): void => {
    formRef.current?.querySelector<HTMLInputElement>(`[data-topic-index="${index}"]`)?.focus();
  };
  const setRow = (index: number, value: string): void =>
    setTopics((previous) =>
      withTrailingEmpty(previous.map((row, position) => (position === index ? value : row))),
    );
  const removeRow = (index: number): void =>
    setTopics((previous) =>
      withTrailingEmpty(previous.filter((_, position) => position !== index)),
    );
  const addRow = (): void => {
    pendingFocus.current = topics.length;
    setTopics((previous) => [...previous, ""]);
  };

  async function submit(): Promise<void> {
    setNameTouched(true);
    if (!errors.valid || busy) return;
    const populated = topics.map((topic) => topic.trim()).filter((topic) => topic !== "");
    const done = await run(async () => {
      try {
        await createSubject({ name: name.trim(), topics: populated }, key.current);
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 422)
          setServerName(fieldErrorsFrom(caught.details)["name"] ?? null);
        throw caught;
      }
    }, "Subject added.");
    if (done) onClose();
  }

  const nameError = serverName ?? (nameTouched ? errors.name : null);

  return (
    <form
      ref={formRef}
      className={styles.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="Subject name" {...(nameError ? { error: nameError } : {})}>
        <TextInput
          value={name}
          maxLength={LIMITS.nameLength}
          placeholder="Subject Name"
          invalid={nameError !== null}
          onChange={(event) => {
            setName(event.target.value);
            setServerName(null);
          }}
          onBlur={() => setNameTouched(true)}
        />
      </Field>
      <fieldset
        style={{
          border: 0,
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <legend
          style={{ font: "600 14px/20px var(--font-body, Inter, sans-serif)", marginBottom: 8 }}
        >
          Topics
        </legend>
        {topics.map((topic, index) => (
          <div key={index}>
            <div className={styles.topicRow}>
              <TextInput
                data-topic-index={index}
                aria-label={`Topic ${index + 1}`}
                value={topic}
                maxLength={LIMITS.nameLength}
                placeholder="Add a topic…"
                invalid={errors.topics[index] !== undefined}
                onChange={(event) => setRow(index, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (topic.trim() !== "") {
                      if (index === topics.length - 1) addRow();
                      else focusRow(index + 1);
                    }
                  }
                }}
              />
              {topic.trim() !== "" ? (
                <Button variant="secondary" size="sm" onClick={() => removeRow(index)}>
                  Remove
                </Button>
              ) : null}
            </div>
            {errors.topics[index] ? (
              <p className={styles.formError} role="alert">
                {errors.topics[index]}
              </p>
            ) : null}
          </div>
        ))}
        <div>
          <Button variant="ghost" size="sm" onClick={addRow}>
            Add topic
          </Button>
        </div>
        <p className={styles.hintText}>
          A new empty field appears as you type. Duplicate topics are not allowed.
        </p>
      </fieldset>
      {errors.form ? (
        <p className={styles.formError} role="alert">
          {errors.form}
        </p>
      ) : null}
      {error ? (
        <p className={styles.formError} role="alert">
          {error} Your input is kept.
        </p>
      ) : null}
      <div className={styles.formFooter}>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          type="submit"
          loading={busy}
          disabled={name.trim() === "" || !errors.valid || busy}
        >
          Add
        </Button>
      </div>
    </form>
  );
}

/** DSH-S3, DSH-S4: Add New Subject with dynamic topic rows. The form mounts fresh on every open. */
export function AddSubjectModal({ open, onClose, existingNames, subjectCount }: Props) {
  return (
    <Modal open={open} title="Add New Subject" onClose={onClose} size="md">
      {open ? (
        <Body onClose={onClose} existingNames={existingNames} subjectCount={subjectCount} />
      ) : null}
    </Modal>
  );
}
