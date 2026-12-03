"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { LinkButton } from "@/components/courses/LinkButton";
import { BoxFrame } from "@/components/dashboard/BoxFrame";
import { ROUTES } from "@/lib/routes";
import { DIMENSION_COPY } from "@/lib/analysis/copy";
import {
  AXES,
  axisPoint,
  dataPolygon,
  formatDelta,
  formatScore,
  GEOMETRY,
  hasAnyScore,
  progressText,
  radarSummary,
  ringPolygon,
  scoreDelta,
} from "@/lib/analysis/radar";
import {
  DIMENSIONS,
  type Dimension,
  type EvidenceCount,
  type RadarSnapshot,
} from "@/lib/analysis/types";
import styles from "./analysis.module.css";

type Row = {
  key: Dimension;
  label: string;
  value: number | null;
  evidence: EvidenceCount | null;
  delta: number | null;
};

const EMPTY_SCORES = Object.fromEntries(DIMENSIONS.map((key) => [key, null])) as Record<
  Dimension,
  number | null
>;

function labelLines(row: Row): string[] {
  if (row.value !== null) return [row.label, formatScore(row.value)];
  const progress = progressText(row.evidence);
  return progress
    ? [row.label, "Not enough data yet", progress]
    : [row.label, "Not enough data yet"];
}

/** ANL-R1, ANL-R2: inline SVG radar with value labels, hollow markers for missing evidence, tooltip panel and table. */
export function SkillRadar({
  latest,
  baseline,
}: {
  latest: RadarSnapshot | null;
  baseline: RadarSnapshot | null;
}) {
  const [active, setActive] = useState<Dimension | null>(null);
  const [tableView, setTableView] = useState(false);
  const scores = latest?.scores ?? EMPTY_SCORES;

  const rows: Row[] = AXES.map((axis) => ({
    key: axis.key,
    label: axis.label,
    value: scores[axis.key],
    evidence: latest?.evidence[axis.key] ?? null,
    delta: scoreDelta(scores[axis.key], baseline?.scores[axis.key] ?? null),
  }));
  const activeRow = rows.find((row) => row.key === active);

  return (
    <BoxFrame
      title="Skill radar"
      actions={
        <Button variant="ghost" size="sm" onClick={() => setTableView((value) => !value)}>
          {tableView ? "Chart view" : "Table view"}
        </Button>
      }
    >
      <div className={styles.radarWrap}>
        {!hasAnyScore(scores) ? (
          <div>
            <p className={styles.muted}>
              Not enough data yet. Finish a few quizzes and coding tasks to fill your radar.
            </p>
            <div className={styles.actionsRow} style={{ marginTop: 8 }}>
              <LinkButton href={ROUTES.quiz} size="sm">
                Open Quiz
              </LinkButton>
              <LinkButton href={ROUTES.sandbox} size="sm" variant="secondary">
                Open Sandbox
              </LinkButton>
            </div>
          </div>
        ) : null}

        <svg
          className={styles.svg ?? ""}
          viewBox={`0 0 ${GEOMETRY.width} ${GEOMETRY.height}`}
          role="img"
          aria-label={radarSummary(scores)}
          {...(tableView ? { style: { display: "none" } } : {})}
        >
          {[0.25, 0.5, 0.75, 1].map((level) => (
            <polygon key={level} className={styles.ring} points={ringPolygon(level)} />
          ))}
          {AXES.map((axis, index) => {
            const end = axisPoint(index, GEOMETRY.radius);
            return (
              <line
                key={axis.key}
                className={styles.spoke}
                x1={GEOMETRY.cx}
                y1={GEOMETRY.cy}
                x2={end.x}
                y2={end.y}
              />
            );
          })}
          {hasAnyScore(scores) ? (
            <polygon className={styles.area} points={dataPolygon(scores)} />
          ) : null}
          {rows.map((row, index) => {
            const marker = axisPoint(
              index,
              row.value === null ? 12 : (row.value / 100) * GEOMETRY.radius,
            );
            const anchorPoint = axisPoint(index, GEOMETRY.labelRadius);
            const horizontal = (anchorPoint.x - GEOMETRY.cx) / GEOMETRY.labelRadius;
            const vertical = (anchorPoint.y - GEOMETRY.cy) / GEOMETRY.labelRadius;
            const lines = labelLines(row);
            const block = lines.length * 16;
            const firstY =
              vertical < -0.8
                ? anchorPoint.y - block + 12
                : vertical > 0.5
                  ? anchorPoint.y + 8
                  : anchorPoint.y - block / 2 + 12;
            const anchor = horizontal > 0.25 ? "start" : horizontal < -0.25 ? "end" : "middle";
            const describe = (): void => setActive(row.key);
            return (
              <g
                key={row.key}
                className={`${styles.axis} ${active === row.key ? styles.axisActive : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`${row.label}: ${row.value === null ? `not enough data yet, ${progressText(row.evidence) ?? "no evidence yet"}` : formatScore(row.value)}. Show details`}
                onMouseEnter={describe}
                onFocus={describe}
                onClick={describe}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    describe();
                  }
                }}
              >
                <circle className={styles.axisRing} cx={marker.x} cy={marker.y} r={14} />
                <circle
                  className={row.value === null ? styles.markerHollow : styles.markerFilled}
                  cx={marker.x}
                  cy={marker.y}
                  r={5}
                />
                <text x={anchorPoint.x} textAnchor={anchor}>
                  {lines.map((line, lineIndex) => (
                    <tspan
                      key={line}
                      x={anchorPoint.x}
                      y={firstY + lineIndex * 16}
                      className={
                        lineIndex === 0
                          ? styles.axisName
                          : row.value !== null
                            ? styles.axisValue
                            : styles.axisMuted
                      }
                    >
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Always in the DOM for screen readers; shown visibly in Table view (ANL-R1). */}
        <div className={tableView ? undefined : styles.srOnly}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>Skill radar data</caption>
            <thead>
              <tr>
                <th scope="col">Dimension</th>
                <th scope="col">Score</th>
                <th scope="col">Evidence</th>
                <th scope="col">Change vs 30 days ago</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>{row.value === null ? "Not enough data yet" : formatScore(row.value)}</td>
                  <td>{progressText(row.evidence) ?? "No evidence yet"}</td>
                  <td>{row.delta === null ? "No earlier snapshot" : formatDelta(row.delta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className={styles.detail} aria-live="polite">
          {activeRow ? (
            <>
              <p className={styles.detailTitle}>
                {activeRow.label}
                {activeRow.value !== null
                  ? `: ${formatScore(activeRow.value)}`
                  : ": not enough data yet"}
              </p>
              <p>{DIMENSION_COPY[activeRow.key].explains}</p>
              <p>What raises it: {DIMENSION_COPY[activeRow.key].raises}</p>
              {activeRow.value === null && progressText(activeRow.evidence) ? (
                <p>Progress: {progressText(activeRow.evidence)}</p>
              ) : null}
              {activeRow.delta !== null ? (
                <p>{formatDelta(activeRow.delta)} vs 30 days ago</p>
              ) : null}
              {activeRow.key === "theory" &&
              activeRow.evidence?.conceptsHave != null &&
              activeRow.evidence.conceptsNeed != null ? (
                <p>
                  Concepts covered: {activeRow.evidence.conceptsHave}/
                  {activeRow.evidence.conceptsNeed}
                </p>
              ) : null}
              {activeRow.key === "languages" &&
              activeRow.evidence?.byLanguage &&
              Object.keys(activeRow.evidence.byLanguage).length > 0 ? (
                <p>
                  By language:{" "}
                  {Object.entries(activeRow.evidence.byLanguage)
                    .map(([language, score]) => `${language} ${formatScore(score)}`)
                    .join(", ")}
                </p>
              ) : null}
            </>
          ) : (
            <p className={styles.muted}>
              Hover, focus or tap an axis to see what it measures and what raises it.
            </p>
          )}
        </div>
      </div>
    </BoxFrame>
  );
}
