import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { infoFromCode } from "@/lib/chat/errors";
import {
  MAX_HINT_LEVEL,
  canSubmit,
  feedbackNote,
  initialSandboxState,
  latestResult,
  nextHintLevel,
  sandboxReducer,
  solutionNeedsConfirmation,
  sourceBytes,
  MAX_SOURCE_BYTES,
  type SandboxAction,
  type SandboxState,
} from "@/lib/practice/sandboxState";
import { caseResult, runResult, submitResult, task } from "./helpers";

const play = (actions: SandboxAction[], from: SandboxState = initialSandboxState(task())) =>
  actions.reduce(sandboxReducer, from);
const three = (verdicts: Array<"passed" | "wrong_answer">) =>
  verdicts.map((v, i) => caseResult(i, v));

describe("Run and Submit (SBX-5, SBX-6, SBX-7)", () => {
  it("runs one job at a time", () => {
    const running = play([{ type: "run_start" }]);
    expect(running.job).toBe("running");
    expect(sandboxReducer(running, { type: "submit_start" })).toBe(running);
    expect(sandboxReducer(running, { type: "run_start" })).toBe(running);
  });

  it("a run shows its result and becomes the latest", () => {
    const s = play([
      { type: "run_start" },
      { type: "run_ok", result: runResult(three(["passed", "wrong_answer", "passed"])) },
    ]);
    expect(s.job).toBe("idle");
    expect(s.latest).toBe("run");
    expect(latestResult(s)?.passed).toBe(2);
  });

  it("a submit starts the review and remembers exactly what was submitted", () => {
    const s = play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "code v1",
        result: submitResult(three(["passed", "passed", "wrong_answer"]), { submission_number: 2 }),
      },
    ]);
    expect(s.latest).toBe("submit");
    expect(s.submittedSource).toBe("code v1");
    expect(s.submissions).toBe(2);
    expect(s.review).toMatchObject({ status: "streaming", attemptId: "attempt-1" });
  });

  it("a later run does not replace the submission or its review", () => {
    const s = play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "v1",
        result: submitResult(three(["passed", "passed", "passed"])),
      },
      { type: "run_start" },
      {
        type: "run_ok",
        result: runResult(three(["wrong_answer", "wrong_answer", "wrong_answer"])),
      },
    ]);
    expect(s.submit?.verdict).toBe("passed");
    expect(s.review.attemptId).toBe("attempt-1");
    expect(s.latest).toBe("run");
  });

  it("says which submission the feedback refers to when the code changed (SBX-25)", () => {
    const s = play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "v1",
        result: submitResult(three(["passed", "passed", "passed"]), { submission_number: 3 }),
      },
    ]);
    expect(feedbackNote(s, "v1")).toBeNull();
    expect(feedbackNote(s, "v2")).toBe("Feedback refers to your submission #3");
    expect(feedbackNote(initialSandboxState(task()), "anything")).toBeNull();
  });

  it("a failed run or submit goes back to idle and keeps what was there", () => {
    const before = play([
      { type: "run_start" },
      { type: "run_ok", result: runResult(three(["passed", "passed", "passed"])) },
    ]);
    const s = play(
      [
        { type: "submit_start" },
        { type: "job_failed", error: new ApiError(503, "sandbox_unavailable", "x") },
      ],
      before,
    );
    expect(s.job).toBe("idle");
    expect(s.error?.code).toBe("sandbox_unavailable");
    expect(s.run).toBe(before.run);
  });

  it("tells busy and unavailable apart", () => {
    const busy = play([
      { type: "run_start" },
      { type: "job_failed", error: new ApiError(429, "sandbox_busy", "x") },
    ]);
    const unavailable = play([
      { type: "run_start" },
      { type: "job_failed", error: new ApiError(503, "sandbox_unavailable", "x") },
    ]);
    expect(busy.error?.code).toBe("sandbox_busy");
    expect(unavailable.error?.code).toBe("sandbox_unavailable");
    expect(busy.error?.message).not.toBe(unavailable.error?.message);
  });

  it("clears the error when the next run starts", () => {
    const s = play([
      { type: "run_start" },
      { type: "job_failed", error: new Error("x") },
      { type: "run_start" },
    ]);
    expect(s.error).toBeNull();
  });

  it("does not submit empty code, and caps the source at 100 KB (SBX-6, SBX-17)", () => {
    expect(canSubmit("")).toBe(false);
    expect(canSubmit("  \n ")).toBe(false);
    expect(canSubmit("x = 1")).toBe(true);
    expect(sourceBytes("é")).toBe(2);
    expect(sourceBytes("a".repeat(MAX_SOURCE_BYTES + 1)) > MAX_SOURCE_BYTES).toBe(true);
  });
});

describe("review (SBX-8)", () => {
  const submitted = () =>
    play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "v1",
        result: submitResult(three(["passed", "passed", "passed"])),
      },
    ]);

  it("streams, then finishes", () => {
    const s = play(
      [
        { type: "review_stage", stage: "reviewing" },
        { type: "review_token", text: "Good " },
        { type: "review_token", text: "job." },
        { type: "review_done" },
      ],
      submitted(),
    );
    expect(s.review).toMatchObject({ status: "done", text: "Good job.", stage: null });
  });

  it("a failed review keeps the test results and the partial text, and offers a retry without running code", () => {
    let s = play(
      [
        { type: "review_token", text: "Part" },
        { type: "review_failed", error: infoFromCode("ai_unavailable") },
      ],
      submitted(),
    );
    expect(s.review.status).toBe("failed");
    expect(s.review.text).toBe("Part");
    expect(s.submit?.verdict).toBe("passed");
    expect(s.job).toBe("idle");
    s = sandboxReducer(s, { type: "review_retry" });
    expect(s.review).toMatchObject({ status: "streaming", text: "", attemptId: "attempt-1" });
    expect(s.job).toBe("idle");
    expect(s.run).toBeNull();
  });

  it("a finished review ignores a late failure", () => {
    const done = play([{ type: "review_done" }], submitted());
    expect(
      sandboxReducer(done, { type: "review_failed", error: infoFromCode("stream_closed") }),
    ).toBe(done);
  });

  it("retry only applies to a failed review", () => {
    const s = submitted();
    expect(sandboxReducer(s, { type: "review_retry" })).toBe(s);
  });

  it("starts without a review when the server sent none", () => {
    const s = play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "v",
        result: submitResult(three(["passed", "passed", "passed"]), { review_pending: false }),
      },
    ]);
    expect(s.review.status).toBe("idle");
  });
});

describe("hints, solution and reflection (SBX-21, SBX-22)", () => {
  it("climbs one level at a time up to four", () => {
    expect(nextHintLevel(0)).toBe(1);
    expect(nextHintLevel(3)).toBe(4);
    expect(nextHintLevel(MAX_HINT_LEVEL)).toBeNull();
    const s = play([
      { type: "hint_ok", hint: { level: 1, text: "Think about neighbours", next_level: 2 } },
      { type: "hint_ok", hint: { level: 2, text: "Use two loops", next_level: 3 } },
    ]);
    expect(s.hintLevel).toBe(2);
    expect(s.hints.map((h) => h.level)).toEqual([1, 2]);
  });

  it("starts from the level the server reports and never goes down", () => {
    const s = play(
      [{ type: "hint_ok", hint: { level: 1, text: "again", next_level: 2 } }],
      initialSandboxState(task({ hint_level: 3 })),
    );
    expect(s.hintLevel).toBe(3);
  });

  it("asks for a confirmation only before the first submission", () => {
    expect(solutionNeedsConfirmation(0)).toBe(true);
    expect(solutionNeedsConfirmation(1)).toBe(false);
  });

  it("remembers that the solution was viewed", () => {
    const s = play([
      { type: "solution_ok", solution: { language: "python", code: "x", explanation: "y" } },
    ]);
    expect(s.solutionViewed).toBe(true);
    expect(initialSandboxState(task({ solution_viewed: true })).solutionViewed).toBe(true);
  });

  it("the reflection prompt can be dismissed, and comes back with the next submission", () => {
    let s = play([
      { type: "submit_start" },
      {
        type: "submit_ok",
        source: "v",
        result: submitResult(three(["passed", "passed", "passed"]), {
          reflection_prompt: "What did you learn?",
        }),
      },
    ]);
    s = sandboxReducer(s, { type: "dismiss_reflection" });
    expect(s.reflectionDismissed).toBe(true);
    s = play(
      [
        { type: "submit_start" },
        {
          type: "submit_ok",
          source: "w",
          result: submitResult(three(["passed", "passed", "passed"])),
        },
      ],
      s,
    );
    expect(s.reflectionDismissed).toBe(false);
  });

  it("selects a case and a tab", () => {
    const s = play([
      { type: "select_case", index: 2 },
      { type: "set_tab", tab: "review" },
    ]);
    expect([s.selectedCase, s.tab]).toEqual([2, "review"]);
  });
});
