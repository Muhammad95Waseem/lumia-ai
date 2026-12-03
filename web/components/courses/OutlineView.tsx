"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Circle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconLock,
} from "@/components/ui/icons";
import { ROUTES } from "@/lib/routes";
import { isOpenable, STATUS_TEXT, type ActivityState } from "@/lib/courses/outline";
import { useCoursesUi } from "@/lib/stores/courses";
import type { ActivityStatus, CourseOutline, OutlineActivity } from "@/lib/courses/types";
import { ActivityTypeIcon } from "./ActivityTypeChip";
import styles from "./OutlineView.module.css";

type Props = { outline: CourseOutline; states: Record<string, ActivityState> };

function StatusIcon({ status }: { status: ActivityStatus }) {
  switch (status) {
    case "completed":
      return <IconCheck size={18} />;
    case "locked":
      return <IconLock size={18} />;
    case "pending":
      return <IconClock size={18} />;
    case "current":
      return <span className={styles.currentDot} aria-hidden />;
    case "available":
      return <Circle size={18} aria-hidden />;
  }
}

type RowProps = {
  activity: OutlineActivity;
  state: ActivityState;
  courseId: string;
  onBlocked: (message: string) => void;
};

function Row({ activity, state, courseId, onBlocked }: RowProps) {
  const body = (
    <>
      <span className={styles.statusIcon}>
        <StatusIcon status={state.status} />
      </span>
      <ActivityTypeIcon type={activity.type} size={16} />
      <span className={styles.rowTitle}>
        {activity.title}
        {activity.required ? null : <span className={styles.optional}> · Optional</span>}
      </span>
      <span className={styles.statusText}>{STATUS_TEXT[state.status]}</span>
    </>
  );
  const rowClass = `${styles.row} ${state.status === "current" ? styles.rowCurrent : ""} ${isOpenable(state.status) ? "" : styles.rowLocked}`;

  if (isOpenable(state.status)) {
    return (
      <li>
        <Link
          className={rowClass}
          href={`${ROUTES.courses}/${courseId}?activity=${activity.id}`}
          aria-current={state.status === "current" ? "step" : undefined}
        >
          {body}
        </Link>
      </li>
    );
  }
  // Locked and not-yet-generated rows stay visible but cannot be opened (CRS-12).
  return (
    <li>
      <button
        type="button"
        className={rowClass}
        aria-disabled="true"
        onClick={() =>
          onBlocked(
            state.status === "pending"
              ? "This activity is still being generated."
              : state.blockedBy
                ? `Complete “${state.blockedBy}” first.`
                : "Finish the earlier steps first.",
          )
        }
      >
        {body}
      </button>
    </li>
  );
}

export function OutlineView({ outline, states }: Props) {
  const router = useRouter();
  const collapsed = useCoursesUi((state) => state.collapsedModules);
  const toggleModule = useCoursesUi((state) => state.toggleModule);
  const [notice, setNotice] = useState("");

  // CRS-11: Back returns to the activity the student came from; the history entry keeps that URL.
  const goBack = useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.push(`${ROUTES.courses}/${outline.id}`);
  }, [router, outline.id]);

  // Esc is a window-level keyboard event, which lives outside React.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !event.defaultPrevented) goBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goBack]);

  const done = new Set(outline.completedIds);

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>{outline.title}</h1>
      <div className={styles.columns}>
        <section aria-labelledby="objectives-heading">
          <h2 id="objectives-heading" className={styles.heading}>
            Learning objectives
          </h2>
          {outline.objectives.length > 0 ? (
            <ul className={styles.objectives}>
              {outline.objectives.map((objective) => (
                <li key={objective}>{objective}</li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>No objectives were stored for this course.</p>
          )}
        </section>

        <section aria-labelledby="structure-heading">
          <h2 id="structure-heading" className={styles.heading}>
            Course structure · {outline.percentComplete}% complete
          </h2>
          {outline.modules.length === 0 ? (
            <p className={styles.muted}>The outline is still being generated.</p>
          ) : null}
          {outline.modules.map((module, index) => {
            const isCollapsed = collapsed[module.id] === true;
            const finished = module.activities.filter((activity) => done.has(activity.id)).length;
            const listId = `module-${module.id}`;
            return (
              <div key={module.id} className={styles.module}>
                <button
                  type="button"
                  className={styles.moduleHeader}
                  aria-expanded={!isCollapsed}
                  aria-controls={listId}
                  onClick={() => toggleModule(module.id)}
                >
                  {isCollapsed ? <IconChevronRight size={18} /> : <IconChevronDown size={18} />}
                  <span className={styles.moduleTitle}>
                    Module {index + 1}: {module.title}
                  </span>
                  <span className={styles.moduleCount}>
                    {finished} of {module.activities.length} steps
                  </span>
                </button>
                {isCollapsed ? null : (
                  <ul id={listId} className={styles.list}>
                    {module.activities.map((activity) => {
                      const state = states[activity.id] ?? {
                        status: "locked" as const,
                        blockedBy: null,
                      };
                      return (
                        <Row
                          key={activity.id}
                          activity={activity}
                          state={state}
                          courseId={outline.id}
                          onBlocked={setNotice}
                        />
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
          <p className={styles.notice} role="status" aria-live="polite">
            {notice}
          </p>
        </section>
      </div>
      <div className={styles.footer}>
        <Button variant="secondary" leftIcon={<IconChevronLeft size={16} />} onClick={goBack}>
          Back
        </Button>
      </div>
    </div>
  );
}
