"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IconButton } from "@/components/ui/IconButton";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { TextInput } from "@/components/ui/TextInput";
import { IconCheck, IconEdit, IconTrash } from "@/components/ui/icons";
import { newIdempotencyKey } from "@/lib/api";
import { formatLocal } from "@/lib/format";
import {
  createTopic,
  deleteSubject,
  deleteTopic,
  renameSubject,
  renameTopic,
} from "@/lib/dashboard/actions";
import {
  LIMITS,
  levelLabel,
  subjectProgress,
  TOPIC_STATUS_LABELS,
  understoodCount,
  validateTopicName,
} from "@/lib/dashboard/subjects";
import type { Evidence, MatchingState, Subject, Topic } from "@/lib/dashboard/types";
import { UpdatingNote } from "./UpdatingNote";
import { useAsyncAction } from "./useAsyncAction";
import styles from "./dashboard.module.css";

type Common = { evidence: Evidence[] | null; matching: MatchingState; timezone: string };

const STATUS_TONE: Record<Topic["status"], "neutral" | "sun" | "success"> = {
  not_started: "neutral",
  learning: "sun",
  understood: "success",
};

function WhyPanel({ topic, evidence, matching, timezone }: { topic: Topic } & Common) {
  const rows = evidence?.filter((item) => item.topicId === topic.id) ?? [];
  return (
    <div
      className={styles.why}
      role="region"
      aria-label={`Why ${topic.name} is ${TOPIC_STATUS_LABELS[topic.status]}`}
    >
      {evidence === null ? (
        <p className={styles.whyRow}>The evidence behind this status couldn’t be loaded.</p>
      ) : rows.length === 0 ? (
        <p className={styles.whyRow}>
          No matched activity yet. Finish a related quiz or coding task to build evidence.
        </p>
      ) : (
        <>
          <p className={styles.whyRow}>
            The status is computed from the evidence below. Understood needs a total weight of 1.0
            or more and at least one assessment.
          </p>
          <ul className={styles.list}>
            {rows.map((row, index) => (
              <li key={`${row.topicId}-${index}`} className={styles.whyRow}>
                {row.title ?? "Activity"} · {levelLabel(row.level)} · weight {row.weight.toFixed(2)}
                {row.assessmentPct !== null ? ` · score ${Math.round(row.assessmentPct)}%` : ""}
                {row.occurredAt ? ` · ${formatLocal(row.occurredAt, timezone, "date")}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      {matching.pending > 0 ? (
        <p className={styles.whyRow}>
          {matching.pending} recent {matching.pending === 1 ? "event is" : "events are"} still being
          matched to your topics.
        </p>
      ) : null}
    </div>
  );
}

function TopicRow({ subject, topic, common }: { subject: Subject; topic: Topic; common: Common }) {
  const [why, setWhy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(topic.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { busy, error, run } = useAsyncAction();

  async function save(): Promise<void> {
    const invalid = validateTopicName(draft, subject.topics, topic.id);
    setProblem(invalid);
    if (invalid) return;
    if (await run(() => renameTopic(subject.id, topic.id, draft.trim()), "Topic renamed."))
      setEditing(false);
  }

  return (
    <li className={styles.topicItem}>
      <div className={styles.topicLine}>
        {editing ? (
          <>
            <TextInput
              aria-label={`Rename ${topic.name}`}
              value={draft}
              maxLength={LIMITS.nameLength}
              invalid={problem !== null}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void save();
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setEditing(false);
                }
              }}
            />
            <Button variant="primary" size="sm" loading={busy} onClick={() => void save()}>
              Save
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <span className={styles.topicName}>{topic.name}</span>
            <Chip tone={STATUS_TONE[topic.status]}>{TOPIC_STATUS_LABELS[topic.status]}</Chip>
            <UpdatingNote matching={common.matching} />
            <Button variant="ghost" size="sm" onClick={() => setWhy((value) => !value)}>
              {why ? "Hide why" : "Why?"}
            </Button>
            <IconButton
              label={`Rename ${topic.name}`}
              icon={<IconEdit size={16} />}
              variant="ghost"
              onClick={() => {
                setDraft(topic.name);
                setProblem(null);
                setEditing(true);
              }}
            />
            <IconButton
              label={`Remove ${topic.name}`}
              icon={<IconTrash size={16} />}
              variant="ghost"
              onClick={() => setConfirmOpen(true)}
            />
          </>
        )}
      </div>
      {problem || error ? (
        <p className={styles.formError} role="alert">
          {problem ?? error}
        </p>
      ) : null}
      {why ? <WhyPanel topic={topic} {...common} /> : null}
      <ConfirmDialog
        open={confirmOpen}
        title="Remove this topic?"
        message={`“${topic.name}” is removed from ${subject.name} and its progress is recalculated. Your activity history is not deleted.`}
        confirmLabel="Remove topic"
        tone="danger"
        onConfirm={() =>
          void run(() => deleteTopic(subject.id, topic.id), "Topic removed.").then(
            (done) => done && setConfirmOpen(false),
          )
        }
        onCancel={() => setConfirmOpen(false)}
      />
    </li>
  );
}

/** DSH-S5: topic statuses, the Why? explanation, and subject and topic editing. */
export function SubjectDetail({
  subject,
  onClose,
  ...common
}: { subject: Subject; onClose: () => void } & Common) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(subject.name);
  const [newTopic, setNewTopic] = useState("");
  const [topicProblem, setTopicProblem] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rename = useAsyncAction();
  const add = useAsyncAction();
  const remove = useAsyncAction();
  const progress = subjectProgress(subject.topics);

  async function addTopic(): Promise<void> {
    const invalid = validateTopicName(newTopic, subject.topics);
    setTopicProblem(invalid);
    if (invalid) return;
    if (
      await add.run(
        () => createTopic(subject.id, newTopic.trim(), newIdempotencyKey()),
        "Topic added.",
      )
    )
      setNewTopic("");
  }

  return (
    <div className={styles.overlayBody}>
      <div className={styles.detailHead}>
        {editing ? (
          <>
            <TextInput
              aria-label="Subject name"
              value={name}
              maxLength={LIMITS.nameLength}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              variant="primary"
              size="sm"
              loading={rename.busy}
              disabled={name.trim() === ""}
              onClick={() =>
                void rename
                  .run(() => renameSubject(subject.id, name.trim()), "Subject renamed.")
                  .then((done) => done && setEditing(false))
              }
            >
              Save
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setName(subject.name);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </>
        ) : (
          <>
            <h3 className={styles.boxTitle}>{subject.name}</h3>
            <div className={styles.boxActions}>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<IconEdit size={16} />}
                onClick={() => setEditing(true)}
              >
                Edit name
              </Button>
              <Button
                variant="danger"
                size="sm"
                leftIcon={<IconTrash size={16} />}
                onClick={() => setConfirmOpen(true)}
              >
                Delete subject
              </Button>
            </div>
          </>
        )}
      </div>
      {rename.error ? (
        <p className={styles.formError} role="alert">
          {rename.error}
        </p>
      ) : null}
      <ProgressBar value={progress} label={`${subject.name}: ${progress}% of topics understood`} />
      <p className={styles.itemMeta}>
        {understoodCount(subject.topics)} of {subject.topics.length} topics understood · {progress}%
      </p>

      {subject.topics.length === 0 ? (
        <p className={styles.hintText}>No topics yet. Add topics to track your progress.</p>
      ) : null}
      <ul className={styles.list}>
        {subject.topics.map((topic) => (
          <TopicRow key={topic.id} subject={subject} topic={topic} common={common} />
        ))}
      </ul>

      <form
        className={styles.topicRow}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void addTopic();
        }}
      >
        <TextInput
          aria-label="New topic"
          placeholder="Add a topic…"
          value={newTopic}
          maxLength={LIMITS.nameLength}
          invalid={topicProblem !== null}
          onChange={(event) => setNewTopic(event.target.value)}
        />
        <Button
          variant="primary"
          size="sm"
          type="submit"
          loading={add.busy}
          leftIcon={<IconCheck size={16} />}
        >
          Add topic
        </Button>
      </form>
      {topicProblem || add.error || remove.error ? (
        <p className={styles.formError} role="alert">
          {topicProblem ?? add.error ?? remove.error}
        </p>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        title="Delete this subject?"
        message={`“${subject.name}” and its topics are deleted. Reminders that belong to it are kept and move to Other.`}
        confirmLabel="Delete subject"
        tone="danger"
        onConfirm={() =>
          void remove
            .run(() => deleteSubject(subject.id), "Subject deleted.")
            .then((done) => {
              if (done) {
                setConfirmOpen(false);
                onClose();
              }
            })
        }
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
