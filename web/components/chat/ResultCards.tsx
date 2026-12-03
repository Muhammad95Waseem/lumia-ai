"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { IconBook, IconCode, IconQuiz, IconWarning } from "@/components/ui/icons";
import { Chip } from "@/components/ui/Chip";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { Spinner } from "@/components/ui/Spinner";
import { KIND_CAPTIONS, OPEN_LABELS, cardSubtitle, isTemporary } from "@/lib/chat/cards";
import { jobStageLabel } from "@/lib/chat/jobs";
import type { ResourceCard } from "@/lib/chat/types";
import { useCourseJob, type CourseJobInfo } from "@/lib/chat/useCourseJob";
import { usePollJob } from "@/lib/chat/usePollJob";
import styles from "./ResultCards.module.css";

const TILE_ICONS: Record<ResourceCard["kind"], ReactNode> = {
  task: <IconCode size={20} />,
  quiz: <IconQuiz size={20} />,
  course: <IconBook size={20} />,
};

// CHAT-12: compact cards that link to Sandbox, Quiz or the course. Only the coding card is yellow (UX 6.3).
export function CardRow({
  cards,
  courseJobs,
}: {
  cards: readonly ResourceCard[];
  courseJobs: Record<string, CourseJobInfo>;
}) {
  if (cards.length === 0) return null;
  return (
    <div className={styles.row}>
      {cards.map((card) =>
        card.kind === "course" ? (
          <CourseCard
            key={card.id}
            card={card}
            initial={card.ref_id ? (courseJobs[card.ref_id] ?? null) : null}
          />
        ) : (
          <ResultCardView key={card.id} card={card} />
        ),
      )}
    </div>
  );
}

function CardShell({ card, children }: { card: ResourceCard; children: ReactNode }) {
  const sun = card.kind === "task" && card.state === "available";
  const subtitle = cardSubtitle(card);
  return (
    <article
      className={[
        styles.card,
        sun ? styles.sun : "",
        card.state !== "available" ? styles.gone : "",
      ].join(" ")}
    >
      <span className={styles.tile} aria-hidden="true">
        {TILE_ICONS[card.kind]}
      </span>
      <div className={styles.text}>
        <p className={styles.caption}>{KIND_CAPTIONS[card.kind]}</p>
        <h3 className={styles.title}>{subtitle ? `${card.title} · ${subtitle}` : card.title}</h3>
        {children}
      </div>
    </article>
  );
}

export function ResultCardView({ card }: { card: ResourceCard }) {
  if (card.state !== "available") {
    return (
      <CardShell card={card}>
        <p className={styles.note}>No longer available</p>
      </CardShell>
    );
  }
  return (
    <CardShell card={card}>
      {isTemporary(card) ? <Chip tone="neutral">Temporary · expires with your session</Chip> : null}
      <Link href={card.href} className={card.kind === "task" ? styles.primary : styles.secondary}>
        {OPEN_LABELS[card.kind]} <span aria-hidden="true">→</span>
      </Link>
    </CardShell>
  );
}

// A course card follows its generation job every 3 s while the tab is visible and shows the stage (CHAT-15).
function CourseCard({ card, initial }: { card: ResourceCard; initial: CourseJobInfo | null }) {
  const info = useCourseJob(card.ref_id, initial);
  const generating = info?.state === "queued" || info?.state === "generating";
  const { job, failed } = usePollJob(info && generating ? info.jobId : null);

  if (card.state !== "available") return <ResultCardView card={card} />;

  const jobFailed = info?.state === "failed" || job?.status === "failed" || job?.status === "dead";
  const jobDone = job?.status === "done";
  const stillWorking = generating && !jobDone && !jobFailed;

  return (
    <CardShell card={card}>
      {jobFailed ? (
        <p className={styles.problem}>
          <IconWarning size={16} /> The course couldn’t be finished. Ask again from the chat.
        </p>
      ) : stillWorking ? (
        <div className={styles.progress} aria-live="polite">
          <p className={styles.stage}>
            <Spinner size={16} /> {job ? jobStageLabel(job) : "Queued"}
          </p>
          {job && job.progress.total_steps > 0 ? (
            <ProgressBar
              value={Math.round((job.progress.step / job.progress.total_steps) * 100)}
              label="Course generation progress"
            />
          ) : null}
          {failed ? <p className={styles.note}>Progress can’t be refreshed right now.</p> : null}
        </div>
      ) : (
        <Link href={card.href} className={styles.secondary}>
          {OPEN_LABELS.course} <span aria-hidden="true">→</span>
        </Link>
      )}
    </CardShell>
  );
}
