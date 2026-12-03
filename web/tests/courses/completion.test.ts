import { describe, expect, it } from "vitest";
import {
  completionReducer,
  saveErrorMessage,
  SAVE_FAILED_MESSAGE,
  type CompletionState,
} from "@/lib/courses/completion";
import { nextDestination } from "@/lib/courses/navigation";
import { isActivityLocked } from "@/lib/courses/errors";
import { readingGateMet, scrollFraction, contentFits } from "@/lib/courses/reading";
import type { CourseProgress } from "@/lib/courses/types";

const progress = (overrides: Partial<CourseProgress> = {}): CourseProgress =>
  ({
    course_id: "c1",
    status: "in_progress",
    percent: 40,
    completed_required: 8,
    required_total: 20,
    current_activity_id: "a2",
    next_activity_id: "a2",
    completed_activity_ids: [],
    ...overrides,
  }) as CourseProgress;

describe("completion state (CRS-18)", () => {
  const idle: CompletionState = { kind: "idle" };

  it("is saved only after a save started and the server answered", () => {
    const saving = completionReducer(idle, { type: "start" });
    expect(saving.kind).toBe("saving");
    expect(completionReducer(saving, { type: "success", progress: progress() }).kind).toBe("saved");
  });
  it("ignores a success that no request is waiting for", () => {
    expect(completionReducer(idle, { type: "success", progress: progress() }).kind).toBe("idle");
  });
  it("never shows completion when the save failed", () => {
    const failed = completionReducer(completionReducer(idle, { type: "start" }), {
      type: "failure",
      message: "No connection",
    });
    expect(failed).toEqual({ kind: "failed", message: "No connection" });
    expect(failed.kind).not.toBe("saved");
  });
  it("lets a retry start again after a failure", () => {
    const failed: CompletionState = { kind: "failed", message: "x" };
    expect(completionReducer(failed, { type: "start" }).kind).toBe("saving");
  });
  it("ignores a second start while saving", () => {
    const saving: CompletionState = { kind: "saving" };
    expect(completionReducer(saving, { type: "start" })).toBe(saving);
  });
  it("shows the server message of an API error and a generic text otherwise", () => {
    expect(saveErrorMessage({ status: 422, message: "Pass the quiz first." })).toBe(
      "Pass the quiz first.",
    );
    expect(saveErrorMessage(new TypeError("Failed to fetch"))).toBe(SAVE_FAILED_MESSAGE);
    expect(saveErrorMessage(null)).toBe(SAVE_FAILED_MESSAGE);
  });
});

describe("next destination", () => {
  it("opens the server next activity", () => {
    expect(nextDestination("c1", progress({ next_activity_id: "a9" }))).toEqual({
      href: "/courses/c1?activity=a9",
      notice: null,
    });
  });
  it("returns to the library with a success notice when the course is completed", () => {
    const result = nextDestination("c1", progress({ next_activity_id: null, status: "completed" }));
    expect(result.href).toBe("/courses");
    expect(result.notice?.kind).toBe("success");
  });
  it("opens the outline when the next module is still being generated", () => {
    const result = nextDestination("c1", progress({ next_activity_id: null }));
    expect(result.href).toBe("/courses/c1/outline");
    expect(result.notice?.kind).toBe("info");
  });
});

describe("locked activity detection (CRS-9)", () => {
  it("recognises 422 and 409 with details.reason activity_locked", () => {
    expect(isActivityLocked({ status: 422, details: { reason: "activity_locked" } })).toBe(true);
    expect(isActivityLocked({ status: 409, details: { reason: "activity_locked" } })).toBe(true);
  });
  it("does not treat other errors as locked", () => {
    expect(isActivityLocked({ status: 422, details: { reason: "other" } })).toBe(false);
    expect(isActivityLocked({ status: 500, details: { reason: "activity_locked" } })).toBe(false);
    expect(isActivityLocked(new Error("x"))).toBe(false);
    expect(isActivityLocked(null)).toBe(false);
  });
});

describe("reading gate (PRD 6.6.5)", () => {
  it("needs a 5 second dwell for a short reading", () => {
    expect(readingGateMet({ fits: true, fraction: 1, dwellSeconds: 4 })).toBe(false);
    expect(readingGateMet({ fits: true, fraction: 1, dwellSeconds: 5 })).toBe(true);
  });
  it("needs 90% scroll for a long reading", () => {
    expect(readingGateMet({ fits: false, fraction: 0.89, dwellSeconds: 120 })).toBe(false);
    expect(readingGateMet({ fits: false, fraction: 0.9, dwellSeconds: 0 })).toBe(true);
  });
  it("measures the scroll fraction", () => {
    expect(scrollFraction(0, 1000, 500)).toBe(0);
    expect(scrollFraction(250, 1000, 500)).toBe(0.5);
    expect(scrollFraction(900, 1000, 500)).toBe(1);
    expect(scrollFraction(0, 500, 500)).toBe(1);
    expect(contentFits(500, 500)).toBe(true);
    expect(contentFits(900, 500)).toBe(false);
  });
});
