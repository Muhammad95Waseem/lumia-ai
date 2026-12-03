"use client";

import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { ApiError } from "@/lib/api";
import { Segmented } from "@/components/ui/Segmented";
import { infoFromCode, toErrorInfo } from "@/lib/chat/errors";
import { runCode, saveCourseDraft, streamReview, submitCode } from "@/lib/practice/sandboxApi";
import { canSubmit, initialSandboxState, sandboxReducer } from "@/lib/practice/sandboxState";
import type { Language, SubmitResult, TaskView } from "@/lib/practice/types";
import { useSandbox } from "@/lib/stores/sandbox";
import { EditorPanel, type DraftStatus } from "./EditorPanel";
import { ResultsPanel } from "./ResultsPanel";
import { TaskPanel } from "./TaskPanel";
import styles from "./SandboxWorkspace.module.css";

export type SandboxWorkspaceProps = {
  task: TaskView;
  mode: "standalone" | "course";
  initialSource?: string;
  course?: { courseId: string; activityId: string };
  onSourceChange?: (language: Language, source: string) => void;
  onPassed?: (result: SubmitResult) => void;
};

type View = "task" | "code" | "results";
type CssVars = CSSProperties & { [name: `--${string}`]: string };

const DRAFT_DELAY_MS = 1500;
const VIEWS = [
  { value: "task", label: "Task" },
  { value: "code", label: "Code" },
  { value: "results", label: "Results" },
];

// The whole Sandbox UI: statement, editor, tests, results, hints and review (Contract 7.4).
// Mount it with key={task.id} so a new task starts with no stale results (SBX-12).
export function SandboxWorkspace({
  task,
  mode,
  initialSource,
  course,
  onSourceChange,
  onPassed,
}: SandboxWorkspaceProps) {
  const [state, dispatch] = useReducer(sandboxReducer, task, initialSandboxState);
  const [view, setView] = useState<View>("code");
  const [draft, setDraft] = useState<DraftStatus>("idle");
  const [noticeHidden, setNoticeHidden] = useState(false);

  const stored = useSandbox((s) => s.editors[task.id]?.text);
  const fontSize = useSandbox((s) => s.fontSize);
  const replaced = useSandbox((s) => s.replaced);
  const dirty = useSandbox((s) => s.hasUnsavedWork());
  const source = stored ?? task.starter_code;

  const lastJob = useRef<"run" | "submit">("run");
  const reviewController = useRef<AbortController | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingDraft = useRef<string | null>(null);
  const courseRef = useRef(course);

  // The editor text lives in the store; this restores it (this tab's copy, then a server draft, then the starter).
  useEffect(() => {
    useSandbox.getState().initEditor({
      taskId: task.id,
      scope: mode,
      language: task.language,
      starter: task.starter_code,
      initialSource: initialSource ?? null,
    });
  }, [task.id, task.language, task.starter_code, mode, initialSource]);

  useEffect(() => {
    courseRef.current = course;
  }, [course]);

  // Leaving with unsaved code asks first (UX-4). Course tasks keep a server draft instead.
  useEffect(() => {
    if (!dirty || mode !== "standalone") return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, mode]);

  // Unmounting stops a running review stream and sends a draft that is still waiting.
  useEffect(
    () => () => {
      reviewController.current?.abort();
      clearTimeout(draftTimer.current);
      const target = courseRef.current;
      if (target && pendingDraft.current !== null)
        void saveCourseDraft(target.courseId, target.activityId, pendingDraft.current).catch(
          () => undefined,
        );
    },
    [],
  );

  const gone = (err: unknown) => {
    if (err instanceof ApiError && err.status === 404) useSandbox.getState().bumpGone();
  };

  const scheduleDraft = (text: string) => {
    if (!course) return;
    pendingDraft.current = text;
    setDraft("saving");
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      pendingDraft.current = null;
      saveCourseDraft(course.courseId, course.activityId, text)
        .then(() => setDraft("saved"))
        .catch(() => setDraft("failed"));
    }, DRAFT_DELAY_MS);
  };

  const onEditorChange = (text: string) => {
    useSandbox.getState().setText(task.id, text);
    onSourceChange?.(task.language, text);
    scheduleDraft(text);
  };

  const canAct = state.job === "idle" && !replaced;

  const run = () => {
    if (!canAct) return;
    lastJob.current = "run";
    dispatch({ type: "run_start" });
    setView("results");
    runCode({ taskId: task.id, language: task.language, source })
      .then((result) => dispatch({ type: "run_ok", result }))
      .catch((err: unknown) => {
        gone(err);
        dispatch({ type: "job_failed", error: err });
      });
  };

  const startReview = (attemptId: string) => {
    reviewController.current?.abort();
    const controller = new AbortController();
    reviewController.current = controller;
    streamReview(
      attemptId,
      (event) => {
        const text = typeof event.data.text === "string" ? event.data.text : "";
        const stage = typeof event.data.stage === "string" ? event.data.stage : "";
        switch (event.event) {
          case "status":
            if (stage) dispatch({ type: "review_stage", stage });
            return;
          case "token":
            if (text) dispatch({ type: "review_token", text });
            return;
          case "done":
            dispatch({ type: "review_done" });
            return;
          case "error": {
            const code = typeof event.data.code === "string" ? event.data.code : "internal_error";
            const message = typeof event.data.message === "string" ? event.data.message : null;
            dispatch({ type: "review_failed", error: infoFromCode(code, message) });
            return;
          }
          default: {
            const unreachable: never = event.event;
            return unreachable;
          }
        }
      },
      controller.signal,
    )
      .then(() => dispatch({ type: "review_failed", error: infoFromCode("stream_closed") })) // ignored when `done` already arrived
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          dispatch({ type: "review_failed", error: toErrorInfo(err) });
      });
  };

  const submit = () => {
    if (!canAct || !canSubmit(source)) return;
    lastJob.current = "submit";
    const sandbox = useSandbox.getState();
    const key = sandbox.submitKeyFor(task.id, source);
    const submitted = source;
    dispatch({ type: "submit_start" });
    setView("results");
    submitCode({ taskId: task.id, language: task.language, source: submitted, idempotencyKey: key })
      .then((result) => {
        useSandbox.getState().clearSubmitKey();
        useSandbox.getState().markSubmitted(task.id, submitted);
        dispatch({ type: "submit_ok", result, source: submitted });
        if (result.verdict === "passed") onPassed?.(result);
        if (result.review_pending) startReview(result.attempt_id);
      })
      .catch((err: unknown) => {
        // An answer from the server ends this attempt; a lost connection keeps the key so a retry is the same submit.
        if (err instanceof ApiError) useSandbox.getState().clearSubmitKey();
        gone(err);
        dispatch({ type: "job_failed", error: err });
      });
  };

  const retryReview = () => {
    const attemptId = state.review.attemptId;
    if (!attemptId) return;
    dispatch({ type: "review_retry" });
    startReview(attemptId);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (e.shiftKey) submit();
    else run();
  };

  const vars: CssVars = { "--editor-font-size": `${fontSize}px` };

  return (
    <div className={styles.root} style={vars} data-view={view} onKeyDown={onKeyDown}>
      <div className={styles.segment}>
        <Segmented
          options={VIEWS}
          value={view}
          onChange={(v) => setView(v === "task" || v === "results" ? v : "code")}
          aria-label="Sandbox view"
        />
      </div>
      {noticeHidden ? null : (
        <p className={styles.notice} role="note">
          Coding works best on a larger screen. You can still write and run code here.
          <button type="button" className={styles.dismiss} onClick={() => setNoticeHidden(true)}>
            Dismiss
          </button>
        </p>
      )}
      <div className={styles.task}>
        <TaskPanel
          task={task}
          state={state}
          dispatch={dispatch}
          locked={replaced}
          onGone={() => useSandbox.getState().bumpGone()}
        />
      </div>
      <div className={styles.work}>
        <div className={styles.editor}>
          <EditorPanel
            language={task.language}
            source={source}
            job={state.job}
            locked={replaced}
            fontSize={fontSize}
            draft={draft}
            onChange={onEditorChange}
            onRun={run}
            onSubmit={submit}
            onFont={(px) => useSandbox.getState().setFontSize(px)}
          />
        </div>
        <div className={styles.results}>
          <ResultsPanel
            task={task}
            state={state}
            dispatch={dispatch}
            source={source}
            onRetryJob={() => (lastJob.current === "submit" ? submit() : run())}
            onRetryReview={retryReview}
          />
        </div>
      </div>
    </div>
  );
}
