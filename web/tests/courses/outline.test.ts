import { describe, expect, it } from "vitest";
import { activityStates, isOpenable, stepNumber } from "@/lib/courses/outline";
import type { OutlineActivity } from "@/lib/courses/types";

function activity(
  id: string,
  position: number,
  overrides: Partial<OutlineActivity> = {},
): OutlineActivity {
  return {
    id,
    moduleId: "m1",
    position,
    type: "reading",
    title: `Title ${id}`,
    required: true,
    contentState: "ready",
    passThreshold: null,
    ...overrides,
  };
}

const list = [activity("a", 1), activity("b", 2), activity("c", 3), activity("d", 4)];

describe("activity states (CRS-10, CRS-12)", () => {
  it("marks completed, current and locked activities", () => {
    const states = activityStates(list, ["a"], "b");
    expect(states.get("a")?.status).toBe("completed");
    expect(states.get("b")?.status).toBe("current");
    expect(states.get("c")).toEqual({ status: "locked", blockedBy: "Title b" });
    expect(states.get("d")?.status).toBe("locked");
  });
  it("falls back to the first incomplete required activity when the server has no current id", () => {
    const states = activityStates(list, ["a", "b"], null);
    expect(states.get("c")?.status).toBe("current");
    expect(states.get("d")?.status).toBe("locked");
  });
  it("keeps completed activities openable after later ones are done", () => {
    const states = activityStates(list, ["a", "b", "c", "d"], null);
    expect([...states.values()].every((state) => state.status === "completed")).toBe(true);
  });
  it("does not let an optional activity block the ones after it", () => {
    const withOptional = [
      activity("a", 1),
      activity("b", 2, { required: false }),
      activity("c", 3),
    ];
    const states = activityStates(withOptional, ["a"], "c");
    expect(states.get("b")?.status).toBe("available");
    expect(states.get("c")?.status).toBe("current");
  });
  it("shows activities without generated content as pending and not openable", () => {
    const states = activityStates(
      [activity("a", 1), activity("b", 2, { contentState: "pending" })],
      ["a"],
      null,
    );
    expect(states.get("b")?.status).toBe("pending");
    expect(isOpenable("pending")).toBe(false);
  });
  it("only completed, current and available activities can be opened", () => {
    expect(isOpenable("completed")).toBe(true);
    expect(isOpenable("current")).toBe(true);
    expect(isOpenable("available")).toBe(true);
    expect(isOpenable("locked")).toBe(false);
  });
  it("numbers steps by position", () => {
    expect(stepNumber(list, "c")).toBe(3);
    expect(stepNumber([...list].reverse(), "a")).toBe(1);
  });
});
