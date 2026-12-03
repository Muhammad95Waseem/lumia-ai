"use client";

import type { ReactNode } from "react";
import { IconBook, IconCheck, IconCode, IconLock, IconQuiz } from "@/components/ui/icons";
import { Tooltip } from "@/components/ui/Tooltip";
import { COURSE_BLOCKED_HINT, MODE_ORDER, isModeDisabled, modeLabel } from "@/lib/chat/modes";
import type { Mode } from "@/lib/chat/types";
import { useChat } from "@/lib/stores/chat";
import styles from "./ModeToggles.module.css";

const ICONS: Record<Mode, ReactNode> = {
  course: <IconBook size={18} />,
  quiz: <IconQuiz size={18} />,
  code: <IconCode size={18} />,
};

// Course, Quiz, Code (PRD 6.3.2). Independent toggles; Course is exclusive (CHAT-10, CHAT-11).
export function ModeToggles() {
  const modes = useChat((s) => s.modes);
  const toggle = useChat((s) => s.toggleMode);
  const courseBlocked = isModeDisabled("course", modes);

  return (
    <section className={styles.panel} aria-label="Generate">
      <h2 className={styles.caption}>Generate</h2>
      <div className={styles.buttons}>
        {MODE_ORDER.map((mode) => {
          const on = modes.includes(mode);
          const disabled = !on && isModeDisabled(mode, modes);
          // aria-disabled, not disabled: the button keeps focus so its tooltip and hint stay reachable.
          const button = (
            <button
              key={mode}
              type="button"
              className={[styles.toggle, on ? styles.on : "", disabled ? styles.disabled : ""].join(
                " ",
              )}
              aria-pressed={on}
              aria-disabled={disabled}
              aria-describedby={disabled ? "mode-hint" : undefined}
              onClick={() => (disabled ? undefined : toggle(mode))}
            >
              {ICONS[mode]}
              <span className={styles.label}>{modeLabel(mode)}</span>
              {on ? (
                <span className={styles.check}>
                  <IconCheck size={16} />
                </span>
              ) : null}
              {disabled ? (
                <span className={styles.lock}>
                  <IconLock size={16} />
                </span>
              ) : null}
            </button>
          );
          return disabled ? (
            <Tooltip key={mode} text={COURSE_BLOCKED_HINT}>
              {button}
            </Tooltip>
          ) : (
            button
          );
        })}
      </div>
      {courseBlocked || modes.includes("course") ? (
        <p id="mode-hint" className={styles.hint}>
          {COURSE_BLOCKED_HINT}
        </p>
      ) : null}
    </section>
  );
}
