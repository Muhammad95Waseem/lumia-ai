import type { CaseResult, Verdict } from "./types";

// SBX-9: every kind of failure has its own wording; a service failure is never shown as "tests failed".
const LABELS: Record<Verdict, string> = {
  passed: "Passed",
  wrong_answer: "Wrong answer",
  compilation_error: "Compilation error",
  runtime_error: "Runtime error",
  timeout: "Time limit exceeded",
  memory_limit: "Memory limit exceeded",
  output_limit: "Output limit exceeded",
  environment_error: "Environment error",
};

export function verdictLabel(v: Verdict): string {
  return LABELS[v];
}

export type CaseStatus = "notrun" | "passed" | "failed";

export function caseStatus(result: CaseResult | undefined): CaseStatus {
  if (!result) return "notrun";
  return result.verdict === "passed" ? "passed" : "failed";
}

// The three visible cases in order; a case with no result yet is "not run" (the clock icon).
export function visibleCaseStatuses(
  tests: readonly CaseResult[] | null,
  count: number,
): CaseStatus[] {
  return Array.from({ length: count }, (_, i) =>
    caseStatus(tests?.find((t) => t.visible && t.index === i)),
  );
}

export function visibleCounts(tests: readonly CaseResult[]): { passed: number; total: number } {
  const visible = tests.filter((t) => t.visible);
  return { passed: visible.filter((t) => t.verdict === "passed").length, total: visible.length };
}

// Hidden-test failures are reported by category only; the server sends no input or expected data for them (SBX-4).
export function hiddenFailures(tests: readonly CaseResult[]): CaseResult[] {
  return tests.filter((t) => !t.visible && t.verdict !== "passed");
}

export function resultSummary(
  result: { tests: readonly CaseResult[]; compile_error: string | null },
  includesHidden: boolean,
): string {
  if (result.compile_error) return "The code did not compile, so no tests ran.";
  const { passed, total } = visibleCounts(result.tests);
  const base = `${passed} of ${total} visible tests passed`;
  return includesHidden ? `${base} · also checked against hidden edge-case tests` : base;
}

const MAX_MESSAGE_CHARS = 2000;

// Messages from the compiler or runtime are untrusted text. They are shown as plain text and capped.
export function trimMessage(text: string | null): string | null {
  if (text === null) return null;
  const t = text.trim();
  if (t === "") return null;
  return t.length > MAX_MESSAGE_CHARS ? `${t.slice(0, MAX_MESSAGE_CHARS)}\n…` : t;
}
