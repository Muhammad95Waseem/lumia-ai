"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { LinkButton } from "@/components/courses/LinkButton";
import { BoxFrame } from "@/components/dashboard/BoxFrame";
import { monthGrid } from "@/lib/dashboard/calendar";
import { formatDmy, longDate, monthLabel, WEEKDAYS_SHORT } from "@/lib/dashboard/dates";
import { breakdownLines, dayAriaLabel, isFuture, totalActivities } from "@/lib/analysis/heatmap";
import type { ActivityDay } from "@/lib/analysis/types";
import { ROUTES } from "@/lib/routes";
import styles from "./analysis.module.css";

type Props = {
  year: number;
  month: number;
  today: string;
  days: ActivityDay[];
  selectedMonth: string;
  currentMonth: string;
  options: { value: string; label: string }[];
};

const LEVEL_CLASS = [
  styles.level0,
  styles.level1,
  styles.level2,
  styles.level3,
  styles.level4,
] as const;

/** ANL-H1…H6: Monday-first month grid. Level is shown by colour, texture and the printed count. */
export function Heatmap({ year, month, today, days, selectedMonth, currentMonth, options }: Props) {
  const router = useRouter();
  const byDate = useMemo(() => new Map(days.map((day) => [day.localDate, day])), [days]);
  const weeks = useMemo(() => monthGrid(year, month), [year, month]);
  const [selected, setSelected] = useState<string | null>(
    weeks.flat().some((cell) => cell.inMonth && cell.iso === today) ? today : null,
  );
  const [listView, setListView] = useState(false);
  const active = selected ? byDate.get(selected) : undefined;
  const activeDays = days.filter((day) => day.points > 0);

  return (
    <BoxFrame
      title="Learning activity"
      actions={
        <div className={styles.toolbar}>
          <Button variant="ghost" size="sm" onClick={() => setListView((value) => !value)}>
            {listView ? "Grid view" : "List view"}
          </Button>
          <Select
            aria-label="Month"
            value={selectedMonth}
            onChange={(value) =>
              router.push(
                value === currentMonth ? ROUTES.analysis : `${ROUTES.analysis}?month=${value}`,
                { scroll: false },
              )
            }
            options={options}
          />
        </div>
      }
    >
      <h3 className={styles.srOnly}>{monthLabel(year, month)}</h3>
      {listView ? (
        <table className={styles.table}>
          <caption className={styles.srOnly}>
            Learning activity in {monthLabel(year, month)}
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Level</th>
              <th scope="col">Activities</th>
              <th scope="col">Breakdown</th>
            </tr>
          </thead>
          <tbody>
            {activeDays.length === 0 ? (
              <tr>
                <td colSpan={4}>No activity in {monthLabel(year, month)}.</td>
              </tr>
            ) : (
              activeDays.map((day) => (
                <tr key={day.localDate}>
                  <th scope="row">{formatDmy(day.localDate)}</th>
                  <td>{day.level}</td>
                  <td>{totalActivities(day.counts)}</td>
                  <td>
                    {breakdownLines(day.counts)
                      .map((line) => `${line.label}: ${line.count}`)
                      .join(" · ")}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      ) : (
        <div className={styles.heatLayout}>
          <div>
            <div
              className={styles.heatGrid}
              role="grid"
              aria-label={`Learning activity, ${monthLabel(year, month)}`}
            >
              {WEEKDAYS_SHORT.map((weekday) => (
                <div key={weekday} className={styles.weekday} role="columnheader">
                  {weekday}
                </div>
              ))}
              {weeks.flat().map((cell) => {
                if (!cell.inMonth)
                  return (
                    <div key={cell.iso} className={styles.blank} role="gridcell" aria-hidden />
                  );
                if (isFuture(cell.iso, today)) {
                  return (
                    <div
                      key={cell.iso}
                      className={styles.future}
                      role="gridcell"
                      aria-disabled="true"
                      aria-label={`${longDate(cell.iso)}, in the future`}
                    >
                      {cell.day}
                    </div>
                  );
                }
                const day = byDate.get(cell.iso);
                const level = day?.level ?? 0;
                const count = day ? totalActivities(day.counts) : 0;
                const select = (): void => setSelected(cell.iso);
                return (
                  <div key={cell.iso} role="gridcell">
                    <button
                      type="button"
                      className={`${styles.cell} ${LEVEL_CLASS[level]} ${selected === cell.iso ? styles.selectedCell : ""}`}
                      aria-label={dayAriaLabel(longDate(cell.iso), level, count)}
                      aria-pressed={selected === cell.iso}
                      onMouseEnter={select}
                      onFocus={select}
                      onClick={select}
                    >
                      <span>{cell.day}</span>
                      {count > 0 ? <span className={styles.count}>{count}</span> : null}
                    </button>
                  </div>
                );
              })}
            </div>
            <ul
              className={styles.legend}
              aria-label="Activity levels from 0 to 4"
              style={{ marginTop: 12 }}
            >
              <li>Less</li>
              {LEVEL_CLASS.map((levelClass, level) => (
                <li
                  key={level}
                  className={`${styles.swatch} ${levelClass}`}
                  title={`Level ${level}`}
                >
                  <span className={styles.srOnly}>Level {level}</span>
                </li>
              ))}
              <li>More</li>
            </ul>
          </div>

          <div className={styles.panel} aria-live="polite">
            {selected === null ? (
              <p className={styles.muted}>Hover, focus or tap a day to see its details.</p>
            ) : (
              <>
                <p>
                  <strong>{longDate(selected)}</strong> · Level {active?.level ?? 0}
                </p>
                {active && active.points > 0 ? (
                  <>
                    <p>Activities: {totalActivities(active.counts)}</p>
                    {breakdownLines(active.counts).map((line) => (
                      <p key={line.label}>
                        {line.label}: {line.count}
                      </p>
                    ))}
                  </>
                ) : (
                  <p className={styles.muted}>No activity on this day.</p>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {activeDays.length === 0 ? (
        <div style={{ marginTop: 12 }}>
          <p className={styles.muted}>
            No activity in {monthLabel(year, month)} yet. Finish a quiz or a coding task and it
            appears here.
          </p>
          <div className={styles.actionsRow} style={{ marginTop: 8 }}>
            <LinkButton href={ROUTES.quiz} size="sm">
              Open Quiz
            </LinkButton>
          </div>
        </div>
      ) : null}
    </BoxFrame>
  );
}
