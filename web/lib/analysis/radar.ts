import { getNumeric, getRecord, getString, isRow, type Row } from "@/lib/courses/rows";
import { DIMENSIONS, type Dimension, type EvidenceCount, type RadarSnapshot } from "./types";

export const AXES: { key: Dimension; label: string }[] = [
  { key: "theory", label: "Theory" },
  { key: "logic", label: "Logic" },
  { key: "languages", label: "Languages" },
  { key: "accuracy", label: "Accuracy" },
  { key: "speed", label: "Speed" },
];

export const GEOMETRY = {
  cx: 200,
  cy: 180,
  radius: 120,
  labelRadius: 150,
  width: 400,
  height: 360,
} as const;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Axis i of five, clockwise, starting at the top. */
export function axisPoint(index: number, radius: number): { x: number; y: number } {
  const angle = ((-90 + index * (360 / AXES.length)) * Math.PI) / 180;
  return {
    x: round2(GEOMETRY.cx + radius * Math.cos(angle)),
    y: round2(GEOMETRY.cy + radius * Math.sin(angle)),
  };
}

function toPoints(points: { x: number; y: number }[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

/** Outline of the score area. An axis without enough evidence stays at the centre, so it adds no area (ANL-R2). */
export function dataPolygon(scores: Record<Dimension, number | null>): string {
  return toPoints(
    AXES.map((axis, index) => axisPoint(index, ((scores[axis.key] ?? 0) / 100) * GEOMETRY.radius)),
  );
}

export function ringPolygon(fraction: number): string {
  return toPoints(AXES.map((_, index) => axisPoint(index, GEOMETRY.radius * fraction)));
}

export function hasAnyScore(scores: Record<Dimension, number | null>): boolean {
  return DIMENSIONS.some((key) => scores[key] !== null);
}

/** Displayed scores are whole numbers; the server value is never recomputed. */
export function formatScore(value: number): string {
  return String(Math.round(value));
}

/** "vs 30 days ago" (ANL-R3), computed in the browser from two stored snapshots as Agent 3 specified. */
export function scoreDelta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 10) / 10;
}

export function formatDelta(delta: number): string {
  if (delta === 0) return "no change";
  return `${delta > 0 ? "+" : "−"}${Math.abs(delta)}`;
}

export function progressText(evidence: EvidenceCount | null): string | null {
  return evidence ? `${evidence.have}/${evidence.need} ${evidence.unit}` : null;
}

function parseEvidence(value: unknown): EvidenceCount | null {
  if (!isRow(value)) return null;
  const have = getNumeric(value, "have");
  const need = getNumeric(value, "need");
  const unit = getString(value, "unit");
  if (have === null || need === null || unit === null) return null;
  const languages = getRecord(value, "by_language");
  const byLanguage: Record<string, number> = {};
  if (languages) {
    for (const [language, score] of Object.entries(languages))
      if (typeof score === "number") byLanguage[language] = score;
  }
  return {
    have,
    need,
    unit,
    byLanguage: languages ? byLanguage : null,
    conceptsHave: getNumeric(value, "concepts_have"),
    conceptsNeed: getNumeric(value, "concepts_need"),
  };
}

/** Parses one radar_snapshots row; a missing key becomes "not enough data", never a number. */
export function parseSnapshot(row: Row): RadarSnapshot | null {
  const id = getString(row, "id");
  const takenAt = getString(row, "taken_at");
  const scores = getRecord(row, "scores");
  if (id === null || takenAt === null || scores === null) return null;
  const evidence = getRecord(row, "evidence_counts");
  const parsedScores = {} as Record<Dimension, number | null>;
  const parsedEvidence = {} as Record<Dimension, EvidenceCount | null>;
  for (const key of DIMENSIONS) {
    parsedScores[key] = getNumeric(scores, key);
    parsedEvidence[key] = evidence ? parseEvidence(evidence[key]) : null;
  }
  return { id, takenAt, scores: parsedScores, evidence: parsedEvidence };
}

export function thirtyDaysBefore(takenAt: string): string {
  return new Date(Date.parse(takenAt) - 30 * 86_400_000).toISOString();
}

/** One sentence for assistive technology. */
export function radarSummary(scores: Record<Dimension, number | null>): string {
  const parts = AXES.map((axis) => {
    const value = scores[axis.key];
    return `${axis.label} ${value === null ? "not enough data yet" : formatScore(value)}`;
  });
  return `Skill radar. ${parts.join(", ")}.`;
}
