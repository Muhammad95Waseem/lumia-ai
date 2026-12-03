import { describe, expect, it } from "vitest";
import {
  AXES,
  axisPoint,
  dataPolygon,
  formatDelta,
  formatScore,
  hasAnyScore,
  parseSnapshot,
  progressText,
  radarSummary,
  ringPolygon,
  scoreDelta,
  thirtyDaysBefore,
} from "@/lib/analysis/radar";
import { DIMENSION_COPY } from "@/lib/analysis/copy";

const row = {
  id: "s1",
  taken_at: "2026-11-27T10:00:00Z",
  scores: { theory: 72.5, logic: null, languages: 40, accuracy: 81.3, speed: null },
  evidence_counts: {
    theory: {
      have: 12,
      need: 10,
      unit: "conceptual questions",
      concepts_have: 4,
      concepts_need: 3,
    },
    logic: { have: 2, need: 3, unit: "coding tasks" },
    languages: { have: 6, need: 5, unit: "concepts", by_language: { python: 55, java: 20.5 } },
    accuracy: { have: 9, need: 5, unit: "scored items" },
    speed: { have: 1, need: 5, unit: "timed correct activities" },
  },
};

describe("radar snapshot (ANL-R1, ANL-R2)", () => {
  const snapshot = parseSnapshot(row);
  it("keeps null scores as null, never as a number", () => {
    expect(snapshot?.scores).toEqual({
      theory: 72.5,
      logic: null,
      languages: 40,
      accuracy: 81.3,
      speed: null,
    });
  });
  it("reads the evidence counts for the progress text", () => {
    expect(progressText(snapshot?.evidence.logic ?? null)).toBe("2/3 coding tasks");
    expect(progressText(snapshot?.evidence.speed ?? null)).toBe("1/5 timed correct activities");
    expect(progressText(null)).toBeNull();
  });
  it("reads the theory concept counts and the per-language scores", () => {
    expect(snapshot?.evidence.theory?.conceptsHave).toBe(4);
    expect(snapshot?.evidence.theory?.conceptsNeed).toBe(3);
    expect(snapshot?.evidence.languages?.byLanguage).toEqual({ python: 55, java: 20.5 });
    expect(snapshot?.evidence.logic?.byLanguage).toBeNull();
  });
  it("treats a missing or malformed score as not enough data", () => {
    const broken = parseSnapshot({ ...row, scores: { theory: "high", logic: 10 } });
    expect(broken?.scores.theory).toBeNull();
    expect(broken?.scores.speed).toBeNull();
    expect(broken?.scores.logic).toBe(10);
  });
  it("returns null for a row without scores", () => {
    expect(parseSnapshot({ id: "x", taken_at: "2026-11-27T10:00:00Z" })).toBeNull();
  });
  it("tolerates missing evidence counts", () => {
    expect(parseSnapshot({ ...row, evidence_counts: null })?.evidence.theory).toBeNull();
  });
});

describe("radar geometry", () => {
  it("has the five axes of the PRD in clockwise order from the top", () => {
    expect(AXES.map((axis) => axis.label)).toEqual([
      "Theory",
      "Logic",
      "Languages",
      "Accuracy",
      "Speed",
    ]);
    expect(axisPoint(0, 100)).toEqual({ x: 200, y: 80 });
    expect(axisPoint(0, 0)).toEqual({ x: 200, y: 180 });
    expect(axisPoint(1, 100).x).toBeGreaterThan(200);
    expect(axisPoint(4, 100).x).toBeLessThan(200);
  });
  it("puts an axis without enough evidence at the centre, so it adds no area", () => {
    const polygon = dataPolygon({
      theory: 100,
      logic: null,
      languages: null,
      accuracy: null,
      speed: null,
    });
    const points = polygon.split(" ");
    expect(points).toHaveLength(5);
    expect(points[0]).toBe("200,60");
    expect(points[1]).toBe("200,180");
  });
  it("draws a ring per level", () => {
    expect(ringPolygon(1).split(" ")).toHaveLength(5);
  });
  it("knows whether any dimension has a score", () => {
    expect(
      hasAnyScore({ theory: null, logic: null, languages: null, accuracy: null, speed: null }),
    ).toBe(false);
    expect(
      hasAnyScore({ theory: 0, logic: null, languages: null, accuracy: null, speed: null }),
    ).toBe(true);
  });
});

describe("labels and deltas (ANL-R3)", () => {
  it("shows whole-number scores", () => {
    expect(formatScore(72.5)).toBe("73");
    expect(formatScore(80)).toBe("80");
  });
  it("computes the change against the older snapshot only when both exist", () => {
    expect(scoreDelta(72, 68.5)).toBe(3.5);
    expect(scoreDelta(60, 65)).toBe(-5);
    expect(scoreDelta(null, 50)).toBeNull();
    expect(scoreDelta(50, null)).toBeNull();
    expect(formatDelta(3.5)).toBe("+3.5");
    expect(formatDelta(-5)).toBe("−5");
    expect(formatDelta(0)).toBe("no change");
  });
  it("finds the baseline cut-off 30 days earlier", () => {
    expect(thirtyDaysBefore("2026-11-27T10:00:00.000Z")).toBe("2026-10-28T10:00:00.000Z");
  });
  it("summarises the radar for assistive technology", () => {
    expect(
      radarSummary({ theory: 72, logic: null, languages: 68, accuracy: 80, speed: null }),
    ).toBe(
      "Skill radar. Theory 72, Logic not enough data yet, Languages 68, Accuracy 80, Speed not enough data yet.",
    );
  });
  it("explains every dimension", () => {
    for (const axis of AXES) {
      expect(DIMENSION_COPY[axis.key].explains.length).toBeGreaterThan(10);
      expect(DIMENSION_COPY[axis.key].raises.length).toBeGreaterThan(10);
    }
  });
});
