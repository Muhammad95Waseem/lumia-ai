"use client";

import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Chip } from "@/components/ui/Chip";
import type { SandboxAction, SandboxState } from "@/lib/practice/sandboxState";
import type { TaskView } from "@/lib/practice/types";
import { HintPanel } from "./HintPanel";
import { SolutionSection } from "./SolutionSection";
import styles from "./TaskPanel.module.css";

const DIFFICULTY = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
} as const;

// UX 6.4: title with a difficulty chip, the statement (Requirements, Input and output, Example come from the
// statement itself), then the help sections. The panel scrolls on its own.
export function TaskPanel({
  task,
  state,
  dispatch,
  locked,
  onGone,
}: {
  task: TaskView;
  state: SandboxState;
  dispatch: (a: SandboxAction) => void;
  locked: boolean;
  onGone: () => void;
}) {
  return (
    <section className={styles.panel} aria-label="Task">
      <div className={styles.titleRow}>
        <h1 className={styles.title}>{task.title}</h1>
        {task.difficulty ? <Chip tone="sun">{DIFFICULTY[task.difficulty]}</Chip> : null}
      </div>
      <MarkdownView text={task.statement_md} />
      <HintPanel
        taskId={task.id}
        state={state}
        dispatch={dispatch}
        disabled={locked}
        onGone={onGone}
      />
      <SolutionSection
        taskId={task.id}
        state={state}
        dispatch={dispatch}
        disabled={locked}
        onGone={onGone}
      />
    </section>
  );
}
