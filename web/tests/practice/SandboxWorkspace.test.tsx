// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense, lazy, type ChangeEvent, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { SandboxWorkspace } from "@/components/sandbox/SandboxWorkspace";
import * as api from "@/lib/practice/sandboxApi";
import { resetAllStores } from "@/lib/stores/registry";
import { useSandbox } from "@/lib/stores/sandbox";
import { caseResult, runResult, submitResult, task } from "./helpers";

// CodeMirror needs a real layout engine, so the workspace is tested with a plain text area in its place
// (CodeEditor has its own tests). next/dynamic is replaced by a lazy component that resolves at once.
vi.mock("@/components/sandbox/CodeEditor", () => ({
  CodeEditor: (p: { value: string; onChange: (v: string) => void; readOnly?: boolean }) => (
    <textarea
      aria-label="Code editor"
      value={p.value}
      readOnly={p.readOnly}
      onChange={(e: ChangeEvent<HTMLTextAreaElement>) => p.onChange(e.target.value)}
    />
  ),
}));
vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<ComponentType<Record<string, unknown>>>) => {
    const Lazy = lazy<ComponentType<Record<string, unknown>>>(() =>
      load().then((component) => ({ default: component })),
    );
    return (props: Record<string, unknown>) => (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  },
}));
vi.mock("@/components/markdown/MarkdownView", () => ({
  MarkdownView: (p: { text: string }) => <div>{p.text}</div>,
}));
vi.mock("@/lib/practice/sandboxApi");

const three = (...v: Array<"passed" | "wrong_answer">) =>
  v.map((verdict, i) => caseResult(i, verdict));
const editor = () => screen.findByLabelText("Code editor") as Promise<HTMLTextAreaElement>;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("SandboxWorkspace (Contract 7.4)", () => {
  beforeEach(() => {
    resetAllStores();
    vi.mocked(api.runCode).mockReset();
    vi.mocked(api.submitCode).mockReset();
    vi.mocked(api.streamReview).mockReset().mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it("renders the statement, difficulty, language, three cases and the editor with the starter code", async () => {
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    expect((await editor()).value).toContain("def bubble_sort");
    expect(screen.getByRole("heading", { name: "Bubble Sort" })).toBeTruthy();
    expect(screen.getByText("Beginner")).toBeTruthy();
    expect(screen.getByText("Python")).toBeTruthy();
    expect(screen.getByText(/Do not use sorted/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Case \d, not run$/ })).toHaveLength(3);
    expect(screen.getByRole("button", { name: /Run Code/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Submit Code/ })).toBeTruthy();
    expect(
      screen.getByText("Submissions are also checked against hidden edge-case tests."),
    ).toBeTruthy();
  });

  it("Run sends the code and shows '2 of 3 visible tests passed' with the failing case", async () => {
    vi.mocked(api.runCode).mockResolvedValue(runResult(three("passed", "wrong_answer", "passed")));
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    const text = await editor();
    fireEvent.change(text, { target: { value: "print('x')" } });
    click(/Run Code/);
    await screen.findByText("2 of 3 visible tests passed");
    expect(api.runCode).toHaveBeenCalledWith({
      taskId: "task-1",
      language: "python",
      source: "print('x')",
    });
    expect(screen.getByRole("button", { name: "Case 1, passed" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Case 2, failed" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Case 2, failed" }));
    expect(screen.getByText(/Actual output · Wrong answer/)).toBeTruthy();
    expect(screen.getByText("Expected output")).toBeTruthy();
  });

  it("does not submit empty code", async () => {
    render(<SandboxWorkspace task={task({ starter_code: "" })} mode="standalone" />);
    await editor();
    const submit = screen.getByRole("button", { name: /Submit Code/ }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(api.submitCode).not.toHaveBeenCalled();
  });

  it("Submit uses an idempotency key, shows the submission number and a hidden-test failure by category", async () => {
    vi.mocked(api.submitCode).mockResolvedValue(
      submitResult(
        [
          ...three("passed", "passed", "passed"),
          caseResult(0, "timeout", false, { message: "empty input" }),
        ],
        { submission_number: 2, review_pending: false },
      ),
    );
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    await editor();
    click(/Submit Code/);
    await screen.findByText(/Submission #2/);
    expect(vi.mocked(api.submitCode).mock.calls[0]?.[0].idempotencyKey).toMatch(/\S+/);
    expect(screen.getByText(/also checked against hidden edge-case tests/)).toBeTruthy();
    expect(screen.getByText("Failed an edge-case test: empty input")).toBeTruthy();
    expect(screen.getByText("Hidden tests: 0 of 1 passed.")).toBeTruthy();
  });

  it("streams a review after Submit; a failed review offers Retry review without running the code again", async () => {
    vi.mocked(api.submitCode).mockResolvedValue(submitResult(three("passed", "passed", "passed")));
    vi.mocked(api.streamReview)
      .mockImplementationOnce(async (_id, onEvent) => {
        onEvent({ event: "token", data: { text: "Looks " } });
        onEvent({ event: "error", data: { code: "ai_unavailable", message: "down" } });
      })
      .mockImplementationOnce(async (_id, onEvent) => {
        onEvent({ event: "token", data: { text: "Great work." } });
        onEvent({ event: "done", data: {} });
      });
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    await editor();
    click(/Submit Code/);
    await screen.findByText(/Submission #1/);
    fireEvent.click(screen.getByRole("tab", { name: /Code Review/ }));
    await screen.findByRole("button", { name: "Retry review" });
    expect(screen.getByText(/Your test results are safe/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry review" }));
    await screen.findByText("Great work.");
    expect(api.streamReview).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.streamReview).mock.calls.map((c) => c[0])).toEqual([
      "attempt-1",
      "attempt-1",
    ]);
    expect(api.submitCode).toHaveBeenCalledTimes(1);
    expect(api.runCode).not.toHaveBeenCalled();
  });

  it("says which submission the feedback belongs to after the code changed (SBX-25)", async () => {
    vi.mocked(api.submitCode).mockResolvedValue(
      submitResult(three("passed", "passed", "passed"), {
        submission_number: 3,
        review_pending: false,
      }),
    );
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    const text = await editor();
    click(/Submit Code/);
    await screen.findByText(/Submission #3/);
    fireEvent.change(text, { target: { value: "new code" } });
    expect(screen.getByText("Feedback refers to your submission #3")).toBeTruthy();
  });

  it("shows 'busy' and 'unavailable' as different states, each with a way to try again", async () => {
    vi.mocked(api.runCode)
      .mockRejectedValueOnce(new ApiError(429, "sandbox_busy", "busy"))
      .mockRejectedValueOnce(new ApiError(503, "sandbox_unavailable", "off"));
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    await editor();
    click(/Run Code/);
    const busy = await screen.findByRole("alert");
    expect(busy.textContent).toContain("busy");
    click("Retry");
    const off = await screen.findByText(/temporarily unavailable/);
    expect(off.textContent).toContain("Chat, quizzes and reading still work");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("walks the hint ladder one level at a time", async () => {
    vi.mocked(api.requestHint).mockResolvedValue({
      level: 1,
      text: "Think about neighbours.",
      next_level: 2,
    });
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    await editor();
    click("Get a hint");
    await screen.findByText("Think about neighbours.");
    expect(api.requestHint).toHaveBeenCalledWith("task-1", 1);
    expect(screen.getByText("Hint 1 of 4")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next hint (2 of 4)" })).toBeTruthy();
  });

  it("asks before showing the solution when nothing was submitted yet (SBX-22)", async () => {
    vi.mocked(api.revealSolution).mockResolvedValue({
      language: "python",
      code: "def f(): pass",
      explanation: "Because.",
    });
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    await editor();
    click("Show full solution");
    expect(screen.getByText(/cannot count as Demonstrated evidence/)).toBeTruthy();
    expect(api.revealSolution).not.toHaveBeenCalled();
    click("Show solution");
    await waitFor(() => expect(api.revealSolution).toHaveBeenCalledWith("task-1"));
    await screen.findByText("Solution viewed");
  });

  it("is read-only while the task is replaced elsewhere (EPH-5)", async () => {
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    const text = await editor();
    act(() => useSandbox.getState().setReplaced(true));
    expect(text.readOnly).toBe(true);
    expect((screen.getByRole("button", { name: /Run Code/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole("button", { name: /Submit Code/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("reports unsaved code to the replacement warning, and not after a submission", async () => {
    vi.mocked(api.submitCode).mockResolvedValue(
      submitResult(three("passed", "passed", "passed"), { review_pending: false }),
    );
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    const text = await editor();
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
    fireEvent.change(text, { target: { value: "work in progress" } });
    expect(useSandbox.getState().hasUnsavedWork()).toBe(true);
    click(/Submit Code/);
    await screen.findByText(/Submission #1/);
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
  });

  it("keeps the code when the user leaves and comes back", async () => {
    const { unmount } = render(<SandboxWorkspace task={task()} mode="standalone" />);
    fireEvent.change(await editor(), { target: { value: "kept code" } });
    unmount();
    render(<SandboxWorkspace task={task()} mode="standalone" />);
    expect((await editor()).value).toBe("kept code");
  });

  it("starts with no stale results when a new task replaces the old one (SBX-12)", async () => {
    vi.mocked(api.runCode).mockResolvedValue(runResult(three("passed", "passed", "passed")));
    const { rerender } = render(<SandboxWorkspace key="task-1" task={task()} mode="standalone" />);
    await editor();
    click(/Run Code/);
    await screen.findByText("3 of 3 visible tests passed");
    rerender(
      <SandboxWorkspace
        key="task-2"
        task={task({ id: "task-2", title: "Other" })}
        mode="standalone"
      />,
    );
    expect(screen.queryByText("3 of 3 visible tests passed")).toBeNull();
    expect(screen.getByRole("heading", { name: "Other" })).toBeTruthy();
  });
});

describe("SandboxWorkspace in a course (mode='course')", () => {
  beforeEach(() => {
    resetAllStores();
    vi.mocked(api.saveCourseDraft).mockReset().mockResolvedValue(undefined);
    vi.mocked(api.submitCode).mockReset();
    vi.mocked(api.streamReview).mockReset().mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it("starts from the draft it is given, reports every edit and saves the draft after a pause", async () => {
    const onSourceChange = vi.fn();
    render(
      <SandboxWorkspace
        task={task({ source: "course" })}
        mode="course"
        initialSource="# my draft"
        course={{ courseId: "c1", activityId: "a1" }}
        onSourceChange={onSourceChange}
      />,
    );
    const text = await editor();
    await waitFor(() => expect(text.value).toBe("# my draft"));
    fireEvent.change(text, { target: { value: "# my draft\nx = 1" } });
    expect(onSourceChange).toHaveBeenLastCalledWith("python", "# my draft\nx = 1");
    expect(api.saveCourseDraft).not.toHaveBeenCalled();
    await sleep(1700);
    expect(api.saveCourseDraft).toHaveBeenCalledWith("c1", "a1", "# my draft\nx = 1");
    expect(screen.getByText("Draft saved")).toBeTruthy();
  });

  it("calls onPassed when every required test passes, and never shows the replacement warning state", async () => {
    const result = submitResult(three("passed", "passed", "passed"), { review_pending: false });
    vi.mocked(api.submitCode).mockResolvedValue(result);
    const onPassed = vi.fn();
    render(
      <SandboxWorkspace
        task={task({ source: "course" })}
        mode="course"
        course={{ courseId: "c1", activityId: "a1" }}
        onPassed={onPassed}
      />,
    );
    const text = await editor();
    fireEvent.change(text, { target: { value: "solution" } });
    click(/Submit Code/);
    await waitFor(() => expect(onPassed).toHaveBeenCalledWith(result));
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
  });

  it("does not call onPassed for a failing submission", async () => {
    vi.mocked(api.submitCode).mockResolvedValue(
      submitResult(three("passed", "wrong_answer", "passed"), { review_pending: false }),
    );
    const onPassed = vi.fn();
    render(
      <SandboxWorkspace
        task={task({ source: "course" })}
        mode="course"
        course={{ courseId: "c1", activityId: "a1" }}
        onPassed={onPassed}
      />,
    );
    await editor();
    click(/Submit Code/);
    await screen.findByText(/Submission #1/);
    expect(onPassed).not.toHaveBeenCalled();
  });
});
