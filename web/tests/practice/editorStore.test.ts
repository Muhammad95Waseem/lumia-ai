// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { resetAllStores } from "@/lib/stores/registry";
import { MAX_FONT, MIN_FONT, useSandbox } from "@/lib/stores/sandbox";
import { useChat } from "@/lib/stores/chat";
import { useQuiz } from "@/lib/stores/quiz";
import { loadEditorText, saveEditorText } from "@/lib/practice/storage";

const init = (
  extra: {
    initialSource?: string | null;
    scope?: "standalone" | "course";
    taskId?: string;
    starter?: string;
  } = {},
) =>
  useSandbox.getState().initEditor({
    taskId: extra.taskId ?? "t1",
    scope: extra.scope ?? "standalone",
    language: "python",
    starter: extra.starter ?? "starter",
    initialSource: extra.initialSource ?? null,
  });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("editor text store (SBX)", () => {
  beforeEach(() => resetAllStores());

  it("starts from the starter code", () => {
    expect(init()).toBe("starter");
    expect(useSandbox.getState().editors.t1?.text).toBe("starter");
  });

  it("prefers this tab's saved copy, then a server draft, then the starter", () => {
    expect(init({ initialSource: "server draft" })).toBe("server draft");
    resetAllStores();
    saveEditorText("t1", "local copy");
    expect(init({ initialSource: "server draft" })).toBe("local copy");
  });

  it("keeps the text while the user moves around inside the session", () => {
    init();
    useSandbox.getState().setText("t1", "my code");
    expect(init()).toBe("my code"); // coming back to the page
    expect(useSandbox.getState().editors.t1?.text).toBe("my code");
  });

  it("ignores edits for a task it does not know, and unchanged text", () => {
    useSandbox.getState().setText("ghost", "x");
    expect(useSandbox.getState().editors.ghost).toBeUndefined();
    init();
    const before = useSandbox.getState().editors;
    useSandbox.getState().setText("t1", "starter");
    expect(useSandbox.getState().editors).toBe(before);
  });

  it("copies typing to sessionStorage after a short pause, so a refresh keeps it", async () => {
    init();
    useSandbox.getState().setText("t1", "a");
    useSandbox.getState().setText("t1", "ab");
    expect(loadEditorText("t1")).toBeNull();
    await sleep(500);
    expect(loadEditorText("t1")).toBe("ab");
  });

  it("is cleared by the logout reset, in memory and in sessionStorage", async () => {
    init();
    useSandbox.getState().setText("t1", "secret code");
    await sleep(500);
    resetAllStores();
    expect(useSandbox.getState().editors).toEqual({});
    expect(loadEditorText("t1")).toBeNull();
    expect(useSandbox.getState().activeTaskId).toBeNull();
  });

  it("the logout reset clears every store this agent owns", () => {
    useChat.getState().setDraft("typed");
    useChat.getState().toggleMode("quiz");
    useQuiz.getState().initQuiz("q");
    useQuiz.getState().setAnswers("q", { a: "x" });
    resetAllStores();
    expect(useChat.getState().draft).toBe("");
    expect(useChat.getState().modes).toEqual([]);
    expect(useQuiz.getState().quizzes).toEqual({});
  });
});

describe("replacement warning: unsaved code (SBX-13)", () => {
  beforeEach(() => resetAllStores());

  it("is false for the starter code and for no task", () => {
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
    init();
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
  });

  it("is true once the code differs from the starter and was not submitted", () => {
    init();
    useSandbox.getState().setText("t1", "changed");
    expect(useSandbox.getState().hasUnsavedWork()).toBe(true);
  });

  it("is false after a submission, true again after the next edit", () => {
    init();
    useSandbox.getState().setText("t1", "v1");
    useSandbox.getState().markSubmitted("t1", "v1");
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
    useSandbox.getState().setText("t1", "v2");
    expect(useSandbox.getState().hasUnsavedWork()).toBe(true);
  });

  it("course tasks keep a server draft instead and never trigger the warning", () => {
    init({ scope: "course" });
    useSandbox.getState().setText("t1", "changed");
    expect(useSandbox.getState().hasUnsavedWork()).toBe(false);
  });
});

describe("submit key and view flags", () => {
  beforeEach(() => resetAllStores());

  it("the same code resubmitted after a lost connection reuses the key; changed code gets a new one", () => {
    const a = useSandbox.getState().submitKeyFor("t1", "code");
    expect(useSandbox.getState().submitKeyFor("t1", "code")).toBe(a);
    expect(useSandbox.getState().submitKeyFor("t1", "code 2")).not.toBe(a);
    expect(useSandbox.getState().submitKeyFor("t2", "code 2")).not.toBe(a);
  });

  it("a new key after the previous submit succeeded", () => {
    const a = useSandbox.getState().submitKeyFor("t1", "code");
    useSandbox.getState().clearSubmitKey();
    expect(useSandbox.getState().submitKeyFor("t1", "code")).not.toBe(a);
  });

  it("keeps the font size in range", () => {
    useSandbox.getState().setFontSize(99);
    expect(useSandbox.getState().fontSize).toBe(MAX_FONT);
    useSandbox.getState().setFontSize(1);
    expect(useSandbox.getState().fontSize).toBe(MIN_FONT);
    useSandbox.getState().setFontSize(15.4);
    expect(useSandbox.getState().fontSize).toBe(15);
  });

  it("holds the replaced flag and counts 'gone' signals", () => {
    useSandbox.getState().setReplaced(true);
    useSandbox.getState().bumpGone();
    useSandbox.getState().bumpGone();
    expect(useSandbox.getState().replaced).toBe(true);
    expect(useSandbox.getState().goneTick).toBe(2);
    resetAllStores();
    expect(useSandbox.getState().replaced).toBe(false);
  });
});

describe("quiz store (QZ-14, QZ-16, QZ-17)", () => {
  beforeEach(() => resetAllStores());

  it("restores selections after a refresh from this tab's copy", () => {
    useQuiz.getState().initQuiz("q1");
    useQuiz.getState().setAnswers("q1", { a: "x", b: null });
    useQuiz.setState({ quizzes: {}, activeQuizId: null }); // a refresh: memory gone, sessionStorage stays
    expect(useQuiz.getState().initQuiz("q1")).toEqual({ a: "x", b: null });
  });

  it("an unfinished quiz needs at least one selection and no submission", () => {
    useQuiz.getState().initQuiz("q1");
    expect(useQuiz.getState().hasUnsavedWork()).toBe(false);
    useQuiz.getState().setAnswers("q1", { a: null });
    expect(useQuiz.getState().hasUnsavedWork()).toBe(false);
    useQuiz.getState().setAnswers("q1", { a: "x" });
    expect(useQuiz.getState().hasUnsavedWork()).toBe(true);
  });

  it("a submitted quiz is final: no more answers, nothing stored, no warning", () => {
    useQuiz.getState().initQuiz("q1");
    useQuiz.getState().setAnswers("q1", { a: "x" });
    useQuiz.getState().markSubmitted("q1");
    useQuiz.getState().setAnswers("q1", { a: "y" });
    expect(useQuiz.getState().quizzes.q1?.answers).toEqual({ a: "x" });
    expect(useQuiz.getState().hasUnsavedWork()).toBe(false);
    useQuiz.setState({ quizzes: {}, activeQuizId: null });
    expect(useQuiz.getState().initQuiz("q1")).toEqual({});
  });

  it("one submit key per quiz until it succeeds, so a double click scores once", () => {
    const a = useQuiz.getState().submitKeyFor("q1");
    expect(useQuiz.getState().submitKeyFor("q1")).toBe(a);
    expect(useQuiz.getState().submitKeyFor("q2")).not.toBe(a);
    useQuiz.getState().clearSubmitKey("q1");
    expect(useQuiz.getState().submitKeyFor("q1")).not.toBe(a);
  });
});
