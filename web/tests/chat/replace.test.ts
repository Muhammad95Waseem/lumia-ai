import { beforeEach, describe, expect, it } from "vitest";
import { currentUnsavedFlags, replacementMessage, replacementTargets } from "@/lib/chat/replace";
import { useQuiz } from "@/lib/stores/quiz";
import { useSandbox } from "@/lib/stores/sandbox";

describe("replacement warning (SBX-13, QZ-14)", () => {
  it("warns only for the kinds that would be replaced and have unsaved work", () => {
    expect(replacementTargets(["code"], { sandboxDirty: true, quizDirty: true })).toEqual(["task"]);
    expect(replacementTargets(["quiz"], { sandboxDirty: true, quizDirty: true })).toEqual(["quiz"]);
    expect(replacementTargets(["code", "quiz"], { sandboxDirty: true, quizDirty: true })).toEqual([
      "task",
      "quiz",
    ]);
    expect(replacementTargets(["code", "quiz"], { sandboxDirty: false, quizDirty: false })).toEqual(
      [],
    );
    expect(replacementTargets(["course"], { sandboxDirty: true, quizDirty: true })).toEqual([]);
    expect(replacementTargets([], { sandboxDirty: true, quizDirty: true })).toEqual([]);
  });

  it("writes the confirmation text", () => {
    expect(replacementMessage(["task"])).toBe(
      "Your current task and unsaved code will be replaced.",
    );
    expect(replacementMessage(["quiz"])).toBe("Your unfinished quiz will be discarded.");
    expect(replacementMessage(["task", "quiz"])).toBe(
      "Your current task and unsaved code will be replaced. Your unfinished quiz will be discarded.",
    );
  });

  describe("reads the real stores", () => {
    beforeEach(() => {
      useSandbox.getState().reset();
      useQuiz.getState().reset();
    });

    it("sees unsaved code and an unfinished quiz", () => {
      expect(currentUnsavedFlags()).toEqual({ sandboxDirty: false, quizDirty: false });
      useSandbox
        .getState()
        .initEditor({ taskId: "t", scope: "standalone", language: "python", starter: "s" });
      useSandbox.getState().setText("t", "changed");
      useQuiz.getState().initQuiz("q");
      useQuiz.getState().setAnswers("q", { a: "x" });
      expect(currentUnsavedFlags()).toEqual({ sandboxDirty: true, quizDirty: true });
    });

    it("a submitted quiz and submitted code are not unsaved work", () => {
      useSandbox
        .getState()
        .initEditor({ taskId: "t", scope: "standalone", language: "python", starter: "s" });
      useSandbox.getState().setText("t", "changed");
      useSandbox.getState().markSubmitted("t", "changed");
      useQuiz.getState().initQuiz("q");
      useQuiz.getState().setAnswers("q", { a: "x" });
      useQuiz.getState().markSubmitted("q");
      expect(currentUnsavedFlags()).toEqual({ sandboxDirty: false, quizDirty: false });
    });
  });
});
