"use client";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { IconChevronLeft, IconChevronRight } from "@/components/ui/icons";
import {
  dayLabel,
  dayReminders,
  entriesByDate,
  hasOverdue,
  monthGrid,
  moveFocus,
} from "@/lib/dashboard/calendar";
import { longDate, monthLabel, parseIso, shiftMonth, WEEKDAYS_SHORT } from "@/lib/dashboard/dates";
import type { Reminder } from "@/lib/dashboard/types";
import { AddReminderButton } from "./AddReminderButton";
import { BoxFrame } from "./BoxFrame";
import { ReminderItem } from "./ReminderItem";
import cal from "./calendar.module.css";
import styles from "./dashboard.module.css";

type Props = { reminders: Reminder[]; subjects: { id: string; name: string }[]; today: string };

/** DSH-K1…K5: Monday-first month grid; month navigation never changes the data (DSH-K4). */
export function CalendarBox({ reminders, subjects, today }: Props) {
  const start = parseIso(today) ?? {
    y: new Date().getFullYear(),
    m: new Date().getMonth() + 1,
    d: 1,
  };
  const [view, setView] = useState({ y: start.y, m: start.m });
  const [selected, setSelected] = useState<string | null>(null);
  const [focused, setFocused] = useState(today);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<string | null>(null);

  const weeks = useMemo(() => monthGrid(view.y, view.m), [view]);
  const entries = useMemo(() => entriesByDate(reminders), [reminders]);
  const names = new Map(subjects.map((subject) => [subject.id, subject.name]));
  const inView = weeks.flat().some((cell) => cell.inMonth && cell.iso === focused);
  const tabStop = inView ? focused : (weeks.flat().find((cell) => cell.inMonth)?.iso ?? focused);

  // Moves DOM focus after a keyboard move, once the cell exists in the new month.
  useEffect(() => {
    if (pendingFocus.current) {
      cells.current.get(pendingFocus.current)?.focus();
      pendingFocus.current = null;
    }
  }, [focused, view]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const next = moveFocus(tabStop, event.key);
    if (next === null) return;
    event.preventDefault();
    const parsed = parseIso(next);
    if (parsed && (parsed.y !== view.y || parsed.m !== view.m))
      setView({ y: parsed.y, m: parsed.m });
    pendingFocus.current = next;
    setFocused(next);
  }

  const selectedReminders = selected ? dayReminders(entries.get(selected)) : [];

  return (
    <BoxFrame
      title="Calendar"
      actions={<AddReminderButton {...(selected ? { deadline: selected } : {})} />}
    >
      <div className={cal.head}>
        <h3 className={cal.month} aria-live="polite">
          {monthLabel(view.y, view.m)}
        </h3>
        <div className={cal.nav}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setView({ y: start.y, m: start.m });
              setFocused(today);
            }}
          >
            Today
          </Button>
          <IconButton
            label="Previous month"
            icon={<IconChevronLeft size={18} />}
            variant="ghost"
            onClick={() => setView((v) => shiftMonth(v.y, v.m, -1))}
          />
          <IconButton
            label="Next month"
            icon={<IconChevronRight size={18} />}
            variant="ghost"
            onClick={() => setView((v) => shiftMonth(v.y, v.m, 1))}
          />
        </div>
      </div>

      <div
        className={cal.grid}
        role="grid"
        aria-label={monthLabel(view.y, view.m)}
        onKeyDown={onKeyDown}
      >
        <div className={cal.row} role="row">
          {WEEKDAYS_SHORT.map((weekday) => (
            <div key={weekday} className={cal.weekday} role="columnheader">
              {weekday}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]?.iso} className={cal.row} role="row">
            {week.map((cell) => {
              const entry = entries.get(cell.iso);
              const count = dayReminders(entry).length;
              const overdue = hasOverdue(entry, today);
              const isToday = cell.iso === today;
              return (
                <div key={cell.iso} role="gridcell">
                  <button
                    type="button"
                    ref={(element) => {
                      if (element) cells.current.set(cell.iso, element);
                      else cells.current.delete(cell.iso);
                    }}
                    className={`${cal.cell} ${cell.inMonth ? "" : cal.outside} ${isToday ? cal.today : ""} ${selected === cell.iso ? cal.selected : ""}`}
                    style={{ width: "100%" }}
                    tabIndex={cell.iso === tabStop ? 0 : -1}
                    aria-label={dayLabel(cell.iso, count)}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={selected === cell.iso}
                    onClick={() => {
                      setSelected(cell.iso);
                      setFocused(cell.iso);
                    }}
                  >
                    <span>{cell.day}</span>
                    {count > 0 ? (
                      <span className={cal.marks} aria-hidden>
                        {entry && entry.deadlines.length > 0 ? (
                          <span className={`${cal.dot} ${overdue ? cal.dotOverdue : ""}`} />
                        ) : null}
                        {entry && entry.starts.length > 0 ? (
                          <span className={cal.dotStart} />
                        ) : null}
                        {count > 2 ? <span className={cal.more}>+{count - 2}</span> : null}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className={cal.panel} aria-live="polite">
        {selected === null ? (
          <p className={cal.panelEmpty}>Select a day to see its reminders.</p>
        ) : (
          <>
            <h3 className={cal.panelTitle}>{longDate(selected)}</h3>
            {selectedReminders.length === 0 ? (
              <p className={cal.panelEmpty}>No reminders on this day.</p>
            ) : (
              <ul className={styles.list}>
                {selectedReminders.map((reminder) => (
                  <ReminderItem
                    key={reminder.id}
                    reminder={reminder}
                    subjectName={
                      reminder.subjectId ? (names.get(reminder.subjectId) ?? null) : null
                    }
                    today={today}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </BoxFrame>
  );
}
