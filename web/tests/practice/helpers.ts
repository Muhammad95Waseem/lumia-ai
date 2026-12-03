import type {
  CaseResult,
  QuizResult,
  QuizView,
  RunResult,
  SubmitResult,
  TaskView,
} from "@/lib/practice/types";

export function task(extra: Partial<TaskView> = {}): TaskView {
  return {
    id: "task-1",
    source: "standalone",
    title: "Bubble Sort",
    statement_md: "Write `bubble_sort(items)`.\n\n## Requirements\n- Do not use sorted()",
    language: "python",
    supported_languages: ["python"],
    starter_code: "def bubble_sort(items):\n    pass\n",
    visible_tests: [
      { index: 0, input: "5 2 9 1", expected: "1 2 5 9" },
      { index: 1, input: "3 3 1", expected: "1 3 3" },
      { index: 2, input: "", expected: "" },
    ],
    difficulty: "beginner",
    hint_level: 0,
    solution_viewed: false,
    submissions: 0,
    expires_at: null,
    ...extra,
  };
}

export function caseResult(
  index: number,
  verdict: CaseResult["verdict"],
  visible = true,
  extra: Partial<CaseResult> = {},
): CaseResult {
  return {
    index,
    visible,
    verdict,
    time_ms: 12,
    input: visible ? "in" : null,
    expected: visible ? "out" : null,
    actual: visible ? (verdict === "passed" ? "out" : "wrong") : null,
    message: null,
    ...extra,
  };
}

export function runResult(tests: CaseResult[], extra: Partial<RunResult> = {}): RunResult {
  const passed = tests.filter((t) => t.verdict === "passed").length;
  return {
    verdict: passed === tests.length ? "passed" : "wrong_answer",
    passed,
    total: tests.length,
    compile_error: null,
    tests,
    ...extra,
  };
}

export function submitResult(tests: CaseResult[], extra: Partial<SubmitResult> = {}): SubmitResult {
  const passed = tests.filter((t) => t.verdict === "passed").length;
  return {
    verdict: passed === tests.length ? "passed" : "wrong_answer",
    passed,
    total: tests.length,
    compile_error: null,
    tests,
    attempt_id: "attempt-1",
    submission_number: 1,
    points_awarded: 0,
    review_pending: true,
    ...extra,
  };
}

const opts = (n: number, correct: number) =>
  ["a", "b", "c", "d"].map((id, i) => ({
    id: `${id}${n}`,
    text: `Option ${i === correct ? "right" : "wrong"} ${id}`,
  }));

export function quiz(count = 3): QuizView {
  return {
    id: "quiz-1",
    title: "Sorting basics",
    started_at: "2026-11-28T10:00:00Z",
    expires_at: null,
    questions: Array.from({ length: count }, (_, i) => ({
      id: `q${i + 1}`,
      prompt: `What is question ${i + 1}?`,
      topic: i < 2 ? "Loops" : "Complexity",
      difficulty: "beginner" as const,
      options: opts(i + 1, 1),
    })),
  };
}

// Server verdicts for `quiz()`: question 1 right, 2 wrong, 3 unanswered.
export function quizResult(): QuizResult {
  return {
    attempt_id: "attempt-1",
    total: 3,
    correct: 1,
    incorrect: 1,
    unanswered: 1,
    percent: 33,
    points_awarded: 0,
    items: [
      {
        question_id: "q1",
        selected: "b1",
        correct: true,
        correct_option_id: "b1",
        explanation: "Because b.",
      },
      {
        question_id: "q2",
        selected: "a2",
        correct: false,
        correct_option_id: "b2",
        explanation: "Adjacent elements are compared.",
      },
      {
        question_id: "q3",
        selected: null,
        correct: false,
        correct_option_id: "b3",
        explanation: "Best case is O(n).",
      },
    ],
  };
}
