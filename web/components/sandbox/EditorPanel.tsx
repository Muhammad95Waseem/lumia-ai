"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/Skeleton";
import { Spinner } from "@/components/ui/Spinner";
import { IconPlay } from "@/components/ui/icons";
import { MAX_FONT, MIN_FONT } from "@/lib/stores/sandbox";
import {
  MAX_SOURCE_BYTES,
  canSubmit,
  sourceBytes,
  type SandboxState,
} from "@/lib/practice/sandboxState";
import type { Language } from "@/lib/practice/types";
import styles from "./EditorPanel.module.css";

// CodeMirror is loaded on demand so the initial route stays small (TD 6.2).
const CodeEditor = dynamic(() => import("./CodeEditor").then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <Skeleton height="100%" radius={28} />,
});

const LANGUAGE_LABELS: Record<Language, string> = { python: "Python", cpp: "C++", java: "Java" };

export type DraftStatus = "idle" | "saving" | "saved" | "failed";

export function EditorPanel({
  language,
  source,
  job,
  locked,
  fontSize,
  draft,
  onChange,
  onRun,
  onSubmit,
  onFont,
}: {
  language: Language;
  source: string;
  job: SandboxState["job"];
  locked: boolean;
  fontSize: number;
  draft: DraftStatus;
  onChange: (text: string) => void;
  onRun: () => void;
  onSubmit: () => void;
  onFont: (px: number) => void;
}) {
  const busy = job !== "idle";
  const tooBig = sourceBytes(source) > MAX_SOURCE_BYTES;
  const empty = !canSubmit(source);
  const runOff = busy || locked || tooBig;
  const submitOff = runOff || empty;

  return (
    <section className={styles.surface} aria-label="Code editor panel">
      <div className={styles.top}>
        <span className={styles.language}>{LANGUAGE_LABELS[language]}</span>
        <div className={styles.fonts} role="group" aria-label="Font size">
          <button
            type="button"
            className={styles.fontButton}
            aria-label="Decrease font size"
            disabled={fontSize <= MIN_FONT}
            onClick={() => onFont(fontSize - 1)}
          >
            A−
          </button>
          <button
            type="button"
            className={styles.fontButton}
            aria-label="Increase font size"
            disabled={fontSize >= MAX_FONT}
            onClick={() => onFont(fontSize + 1)}
          >
            A+
          </button>
        </div>
      </div>

      <div className={styles.editor}>
        <CodeEditor
          language={language}
          value={source}
          onChange={onChange}
          readOnly={locked}
          height="100%"
        />
      </div>

      <div className={styles.bar}>
        <p className={styles.status} aria-live="polite">
          {tooBig
            ? "Code is limited to 100 KB."
            : draft === "saving"
              ? "Saving draft…"
              : draft === "saved"
                ? "Draft saved"
                : draft === "failed"
                  ? "Draft not saved"
                  : ""}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.run}
            onClick={onRun}
            disabled={runOff}
            aria-busy={job === "running"}
            title="Run Code (Ctrl/Cmd+Enter)"
          >
            {job === "running" ? <Spinner size={16} /> : <IconPlay size={16} />}
            Run Code
          </button>
          <button
            type="button"
            className={styles.submit}
            onClick={onSubmit}
            disabled={submitOff}
            aria-busy={job === "submitting"}
            title={empty ? "Write some code first" : "Submit Code (Ctrl/Cmd+Shift+Enter)"}
          >
            {job === "submitting" ? <Spinner size={16} /> : null}
            Submit Code
          </button>
        </div>
      </div>
      {locked ? <div className={styles.overlay} aria-hidden="true" /> : null}
    </section>
  );
}
