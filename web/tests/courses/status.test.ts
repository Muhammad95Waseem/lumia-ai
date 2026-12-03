import { describe, expect, it } from "vitest";
import {
  gateMessage,
  generatingLabel,
  generationErrorMessage,
  libraryStatus,
  primaryAction,
  progressionLabel,
  quizPassed,
  sortCourses,
  stageLabel,
  isTerminalJob,
} from "@/lib/courses/status";
import type { CourseRow } from "@/lib/courses/types";

function course(overrides: Partial<CourseRow> = {}): CourseRow {
  return {
    id: "c1",
    title: "Python",
    description: "",
    generationState: "ready",
    jobId: null,
    requiredCount: 20,
    percentComplete: 35,
    modulesTotal: 5,
    modulesReady: 5,
    errorCode: null,
    createdAt: "2026-11-01T10:00:00Z",
    progressStatus: "in_progress",
    currentActivityId: null,
    lastOpenedAt: null,
    stepsDone: 7,
    topic: "Python",
    ...overrides,
  };
}

describe("library status (CRS-1, CRS-2)", () => {
  it("shows generating while queued or generating, whatever the progress row says", () => {
    expect(libraryStatus(course({ generationState: "queued" }))).toBe("generating");
    expect(
      libraryStatus(course({ generationState: "generating", progressStatus: "in_progress" })),
    ).toBe("generating");
  });
  it("shows failed for a failed generation", () => {
    expect(libraryStatus(course({ generationState: "failed" }))).toBe("failed");
  });
  it("uses the progress status for a ready course", () => {
    expect(libraryStatus(course({ progressStatus: "not_started" }))).toBe("not_started");
    expect(libraryStatus(course({ progressStatus: "completed" }))).toBe("completed");
  });
});

describe("primary action", () => {
  it("labels Start, Continue and Review", () => {
    expect(primaryAction(course({ progressStatus: "not_started" }))).toBe("Start");
    expect(primaryAction(course({ progressStatus: "in_progress" }))).toBe("Continue");
    expect(primaryAction(course({ progressStatus: "completed" }))).toBe("Review");
  });
  it("offers Start Module 1 once the first module of a generating course is ready (W-13)", () => {
    const generating = course({ generationState: "generating", progressStatus: "not_started" });
    expect(primaryAction({ ...generating, modulesReady: 0 })).toBeNull();
    expect(primaryAction({ ...generating, modulesReady: 1 })).toBe("Start Module 1");
    expect(primaryAction({ ...generating, modulesReady: 2, progressStatus: "in_progress" })).toBe(
      "Continue",
    );
  });
  it("offers nothing for a failed course", () => {
    expect(primaryAction(course({ generationState: "failed" }))).toBeNull();
  });
});

describe("sorting", () => {
  it("puts the most recently opened first and never-opened courses by creation date", () => {
    const sorted = sortCourses([
      course({ id: "a", lastOpenedAt: "2026-11-02T00:00:00Z" }),
      course({ id: "b", lastOpenedAt: "2026-11-05T00:00:00Z" }),
      course({ id: "c", lastOpenedAt: null, createdAt: "2026-11-10T00:00:00Z" }),
      course({ id: "d", lastOpenedAt: null, createdAt: "2026-11-11T00:00:00Z" }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["b", "a", "d", "c"]);
  });
});

describe("progression controls (CRS-8)", () => {
  it("uses Next for readings and Continue for embedded activities", () => {
    expect(progressionLabel("reading")).toBe("Next");
    expect(progressionLabel("coding")).toBe("Continue");
    expect(progressionLabel("quiz")).toBe("Continue");
  });
  it("explains why the button is disabled", () => {
    expect(gateMessage("coding", null)).toBe("Pass all tests to continue");
    expect(gateMessage("quiz", 0.7)).toBe("Score at least 70% to continue");
    expect(gateMessage("quiz", null)).toBe("Submit the quiz to continue");
  });
  it("passes a quiz at or above the threshold, and always when it is submit only", () => {
    expect(quizPassed(70, 0.7)).toBe(true);
    expect(quizPassed(69, 0.7)).toBe(false);
    expect(quizPassed(0, null)).toBe(true);
    expect(quizPassed(100, 1)).toBe(true);
  });
});

describe("generation text", () => {
  it("builds the n/N modules label", () => {
    expect(generatingLabel(2, 5)).toBe("Generating (2/5 modules)");
    expect(generatingLabel(null, 5)).toBe("Generating (0/5 modules)");
    expect(generatingLabel(null, null)).toBe("Generating");
  });
  it("maps error codes to readable text with a fallback", () => {
    expect(generationErrorMessage("ai_busy")).toContain("busy");
    expect(generationErrorMessage("something_new")).toBe("Generation didn't finish.");
    expect(generationErrorMessage(null).length).toBeGreaterThan(0);
  });
  it("labels the job stages and detects terminal statuses", () => {
    expect(stageLabel("modules")).toBe("Writing modules");
    expect(stageLabel(null)).toBe("Preparing");
    expect(isTerminalJob("done")).toBe(true);
    expect(isTerminalJob("dead")).toBe(true);
    expect(isTerminalJob("running")).toBe(false);
  });
});
