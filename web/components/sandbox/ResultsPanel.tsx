"use client";

import type { ReactNode } from "react";
import { ErrorPanel } from "@/components/chat/ErrorPanel";
import { Button } from "@/components/ui/Button";
import { IconCheck, IconClock, IconInfo, IconWarning, IconX } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/Spinner";
import type { SandboxAction, SandboxState } from "@/lib/practice/sandboxState";
import { feedbackNote, latestResult } from "@/lib/practice/sandboxState";
import type { TaskView } from "@/lib/practice/types";
import {
  hiddenFailures,
  resultSummary,
  trimMessage,
  verdictLabel,
  visibleCaseStatuses,
  type CaseStatus,
} from "@/lib/practice/verdicts";
import { ReviewPanel } from "./ReviewPanel";
import styles from "./ResultsPanel.module.css";

const STATUS_ICON: Record<CaseStatus, ReactNode> = {
  notrun: <IconClock size={14} />,
  passed: <IconCheck size={14} />,
  failed: <IconX size={14} />,
};
const STATUS_WORD: Record<CaseStatus, string> = {
  notrun: "not run",
  passed: "passed",
  failed: "failed",
};

export function ResultsPanel({
  task,
  state,
  dispatch,
  source,
  onRetryJob,
  onRetryReview,
}: {
  task: TaskView;
  state: SandboxState;
  dispatch: (a: SandboxAction) => void;
  source: string;
  onRetryJob: () => void;
  onRetryReview: () => void;
}) {
  const result = latestResult(state);
  const statuses = visibleCaseStatuses(result?.tests ?? null, task.visible_tests.length);
  const reviewing = state.review.status === "streaming";

  return (
    <section className={styles.panel} aria-label="Results">
      <div className={styles.header}>
        <div className={styles.pills} role="group" aria-label="Test cases">
          {task.visible_tests.map((test, i) => {
            const status = statuses[i] ?? "notrun";
            const selected = state.selectedCase === i;
            return (
              <button
                key={test.index}
                type="button"
                className={[
                  styles.pill,
                  selected ? styles.selected : "",
                  styles[status] ?? "",
                ].join(" ")}
                aria-pressed={selected}
                aria-label={`Case ${i + 1}, ${STATUS_WORD[status]}`}
                onClick={() => dispatch({ type: "select_case", index: i })}
              >
                Case {i + 1}
                <span className={styles.statusIcon} aria-hidden="true">
                  {STATUS_ICON[status]}
                </span>
              </button>
            );
          })}
        </div>
        <div className={styles.tabs} role="tablist" aria-label="Result view">
          <button
            type="button"
            role="tab"
            id="tab-output"
            aria-selected={state.tab === "output"}
            aria-controls="panel-output"
            className={state.tab === "output" ? `${styles.tab} ${styles.tabOn}` : styles.tab}
            onClick={() => dispatch({ type: "set_tab", tab: "output" })}
          >
            Output
          </button>
          <button
            type="button"
            role="tab"
            id="tab-review"
            aria-selected={state.tab === "review"}
            aria-controls="panel-review"
            className={state.tab === "review" ? `${styles.tab} ${styles.tabOn}` : styles.tab}
            onClick={() => dispatch({ type: "set_tab", tab: "review" })}
          >
            Code Review
            {reviewing ? (
              <span className={styles.tabStatus} role="status" aria-label="Review in progress">
                <Spinner size={12} />
              </span>
            ) : null}
            {state.review.status === "failed" ? (
              <span className={styles.tabStatus} role="status" aria-label="Review failed">
                <IconWarning size={12} />
              </span>
            ) : null}
          </button>
        </div>
      </div>

      <div className={styles.body}>
        {state.tab === "output" ? (
          <div
            role="tabpanel"
            id="panel-output"
            aria-labelledby="tab-output"
            className={styles.stack}
          >
            <OutputView
              task={task}
              state={state}
              dispatch={dispatch}
              source={source}
              onRetryJob={onRetryJob}
            />
          </div>
        ) : (
          <div role="tabpanel" id="panel-review" aria-labelledby="tab-review">
            <ReviewPanel state={state} source={source} onRetry={onRetryReview} />
          </div>
        )}
      </div>
    </section>
  );
}

function OutputView({
  task,
  state,
  dispatch,
  source,
  onRetryJob,
}: {
  task: TaskView;
  state: SandboxState;
  dispatch: (a: SandboxAction) => void;
  source: string;
  onRetryJob: () => void;
}) {
  const result = latestResult(state);
  const submitted = state.latest === "submit";
  const test = task.visible_tests[state.selectedCase];
  const caseResult = result?.tests.find((t) => t.visible && t.index === test?.index);
  const message = trimMessage(caseResult?.message ?? null);
  const note = feedbackNote(state, source);
  const unavailable = state.error?.code === "sandbox_unavailable";
  const hidden = result && submitted ? result.tests.filter((t) => !t.visible) : [];
  const reflection =
    state.submit && !state.reflectionDismissed ? (state.submit.reflection_prompt ?? null) : null;

  return (
    <>
      {state.job !== "idle" ? (
        <p className={styles.running} role="status">
          <Spinner size={16} />{" "}
          {state.job === "running" ? "Running your code…" : "Checking your code against all tests…"}
        </p>
      ) : null}

      {state.error ? (
        unavailable ? (
          <div className={styles.unavailable} role="status">
            <IconInfo size={20} />
            <p>Code execution is temporarily unavailable. Chat, quizzes and reading still work.</p>
            <Button variant="secondary" size="sm" onClick={onRetryJob}>
              Try again
            </Button>
          </div>
        ) : (
          <ErrorPanel info={state.error} onRetry={onRetryJob} />
        )
      ) : null}

      {result?.compile_error ? (
        <div className={styles.compile}>
          <p className={styles.label}>Compilation error</p>
          <pre className={styles.pre}>{trimMessage(result.compile_error)}</pre>
        </div>
      ) : null}

      {test ? (
        <div className={styles.boxes}>
          <Box label="Input" text={test.input} />
          <Box label="Expected output" text={test.expected} />
          {caseResult ? (
            <Box
              label={`Actual output · ${verdictLabel(caseResult.verdict)}`}
              text={caseResult.actual ?? ""}
              tone={caseResult.verdict === "passed" ? "pass" : "fail"}
              meta={`${caseResult.time_ms} ms`}
            />
          ) : (
            <div className={styles.waiting}>
              <p className={styles.label}>Actual output</p>
              <p className={styles.hint}>Run your code to see it here.</p>
            </div>
          )}
        </div>
      ) : null}

      {message ? (
        <div className={styles.compile}>
          <p className={styles.label}>Message</p>
          <pre className={styles.pre}>{message}</pre>
        </div>
      ) : null}

      {result ? (
        <p className={styles.summary}>
          {resultSummary(result, submitted)}
          {submitted && state.submit ? ` · Submission #${state.submit.submission_number}` : ""}
        </p>
      ) : (
        <p className={styles.summary}>
          Submissions are also checked against hidden edge-case tests.
        </p>
      )}
      {hidden.length > 0 ? (
        <p className={styles.summary}>
          Hidden tests: {hidden.filter((t) => t.verdict === "passed").length} of {hidden.length}{" "}
          passed.
        </p>
      ) : null}
      {result && submitted
        ? hiddenFailures(result.tests).map((t) => (
            <p key={t.index} className={styles.hiddenFail}>
              Failed an edge-case test: {trimMessage(t.message) ?? verdictLabel(t.verdict)}
            </p>
          ))
        : null}
      {note ? <p className={styles.note}>{note}</p> : null}
      {reflection ? (
        <div className={styles.reflection}>
          <p>{reflection}</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => dispatch({ type: "dismiss_reflection" })}
          >
            Dismiss
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Box({
  label,
  text,
  tone,
  meta,
}: {
  label: string;
  text: string;
  tone?: "pass" | "fail";
  meta?: string;
}) {
  return (
    <div
      className={[
        styles.box,
        tone === "fail" ? styles.fail : "",
        tone === "pass" ? styles.pass : "",
      ].join(" ")}
    >
      <p className={styles.label}>
        {label}
        {meta ? <span className={styles.meta}> · {meta}</span> : null}
      </p>
      <pre className={styles.pre}>{text === "" ? "—" : text}</pre>
    </div>
  );
}
