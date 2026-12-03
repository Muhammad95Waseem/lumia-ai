"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { IconChevronRight, IconPlus } from "@/components/ui/icons";
import { subjectProgress, understoodCount } from "@/lib/dashboard/subjects";
import type { Evidence, MatchingState, Subject } from "@/lib/dashboard/types";
import { AddSubjectModal } from "./AddSubjectModal";
import { BoxFrame } from "./BoxFrame";
import { PendingWatcher } from "./PendingWatcher";
import { SubjectDetail } from "./SubjectDetail";
import { UpdatingNote } from "./UpdatingNote";
import styles from "./dashboard.module.css";

type Props = {
  subjects: Subject[];
  evidence: Evidence[] | null;
  matching: MatchingState;
  timezone: string;
};
type View = { kind: "closed" } | { kind: "all" } | { kind: "add" } | { kind: "detail"; id: string };

function SubjectCard({
  subject,
  matching,
  onOpen,
}: {
  subject: Subject;
  matching: MatchingState;
  onOpen: () => void;
}) {
  const progress = subjectProgress(subject.topics);
  return (
    <li>
      <button
        type="button"
        className={styles.subjectCard}
        onClick={onOpen}
        aria-label={`${subject.name}, ${progress}% of topics understood. Open details`}
      >
        <span className={styles.itemTop}>
          <span className={styles.itemTitle}>{subject.name}</span>
          <span className={styles.due}>{progress}%</span>
        </span>
        <ProgressBar value={progress} label={`${subject.name}: ${progress}%`} />
        <span className={styles.itemTop}>
          <span className={styles.itemMeta}>
            {subject.topics.length === 0
              ? "No topics yet. Add topics to track progress."
              : `${understoodCount(subject.topics)} of ${subject.topics.length} topics understood`}
          </span>
          <UpdatingNote matching={matching} />
        </span>
      </button>
    </li>
  );
}

/** DSH-S1, S2, S5: three subject cards, View All, Add New Subject and the subject detail. */
export function SubjectsPanel({ subjects, evidence, matching, timezone }: Props) {
  const [view, setView] = useState<View>({ kind: "closed" });
  const close = (): void => setView({ kind: "closed" });
  const detail =
    view.kind === "detail" ? subjects.find((subject) => subject.id === view.id) : undefined;

  return (
    <>
      <PendingWatcher active={matching.pending > 0} />
      <BoxFrame
        title="Academic Subjects"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<IconPlus size={16} />}
              onClick={() => setView({ kind: "add" })}
            >
              Add New Subject
            </Button>
            {subjects.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => setView({ kind: "all" })}>
                View all <IconChevronRight size={14} />
              </Button>
            ) : null}
          </>
        }
      >
        {subjects.length === 0 ? (
          <div className={styles.empty}>
            <p>No subjects yet. Add a subject and its topics to track what you understand.</p>
          </div>
        ) : (
          <ul className={styles.list}>
            {subjects.slice(0, 3).map((subject) => (
              <SubjectCard
                key={subject.id}
                subject={subject}
                matching={matching}
                onOpen={() => setView({ kind: "detail", id: subject.id })}
              />
            ))}
          </ul>
        )}
      </BoxFrame>

      <Modal open={view.kind === "all"} title="All subjects" onClose={close} size="lg">
        <div className={styles.overlayBody}>
          <ul className={styles.list}>
            {subjects.map((subject) => (
              <SubjectCard
                key={subject.id}
                subject={subject}
                matching={matching}
                onOpen={() => setView({ kind: "detail", id: subject.id })}
              />
            ))}
          </ul>
        </div>
      </Modal>
      <Modal
        open={detail !== undefined}
        title={detail ? detail.name : "Subject"}
        onClose={close}
        size="lg"
      >
        {detail ? (
          <SubjectDetail
            subject={detail}
            evidence={evidence}
            matching={matching}
            timezone={timezone}
            onClose={close}
          />
        ) : null}
      </Modal>
      <AddSubjectModal
        open={view.kind === "add"}
        onClose={close}
        existingNames={subjects.map((subject) => subject.name)}
        subjectCount={subjects.length}
      />
    </>
  );
}
