"use client";

import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { IconCheck } from "@/components/ui/icons";
import { moveOptionIndex, optionIndexForKey } from "@/lib/practice/keyboard";
import type { QuizQuestionView } from "@/lib/practice/types";
import styles from "./QuestionView.module.css";

const LETTERS = ["A", "B", "C", "D"];

// One question with its options (QZ-6). The selection is marked with a check and a border, not only with colour.
// Arrow keys move between options, A to D or 1 to 4 select, Space selects the focused option, Enter goes on.
export function QuestionView({
  question,
  number,
  total,
  selected,
  disabled,
  headingRef,
  onSelect,
  onEnter,
}: {
  question: QuizQuestionView;
  number: number;
  total: number;
  selected: string | null;
  disabled: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onSelect: (optionId: string) => void;
  onEnter: () => void;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const options = question.options;
  const tabbable =
    options.find((o) => o.id === focusedId)?.id ??
    options.find((o) => o.id === selected)?.id ??
    options[0]?.id ??
    null;

  const focusAt = (i: number) => {
    const option = options[i];
    if (!option) return;
    setFocusedId(option.id);
    refs.current[i]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const picked = optionIndexForKey(e.key, options.length);
    if (picked !== null) {
      e.preventDefault();
      const option = options[picked];
      if (option && !disabled) onSelect(option.id);
      focusAt(picked);
      return;
    }
    const current = Math.max(
      0,
      options.findIndex((o) => o.id === tabbable),
    );
    const moved = moveOptionIndex(current, e.key, options.length);
    if (moved !== null) {
      e.preventDefault();
      focusAt(moved);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault(); // Enter means Next here, not "press the focused option"
      onEnter();
    }
  };

  return (
    <div className={styles.question}>
      <div className={styles.head}>
        <h2 className={styles.number} ref={headingRef} tabIndex={-1}>
          Question {number}
        </h2>
        <span className={styles.counter} aria-label={`Question ${number} of ${total}`}>
          {number} / {total}
        </span>
      </div>
      <div className={styles.prompt} id={`prompt-${question.id}`}>
        <MarkdownView text={question.prompt} />
      </div>
      <div
        className={styles.options}
        role="radiogroup"
        aria-labelledby={`prompt-${question.id}`}
        onKeyDown={onKeyDown}
      >
        {options.map((option, i) => {
          const on = option.id === selected;
          return (
            <button
              key={option.id}
              ref={(el: HTMLButtonElement | null) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={option.id === tabbable ? 0 : -1}
              disabled={disabled}
              className={on ? `${styles.option} ${styles.on}` : styles.option}
              onFocus={() => setFocusedId(option.id)}
              onClick={() => onSelect(option.id)}
            >
              <span className={styles.letter} aria-hidden="true">
                {LETTERS[i] ?? i + 1}
              </span>
              <span className={styles.text}>
                <span className={styles.visuallyHidden}>{`Option ${LETTERS[i] ?? i + 1}: `}</span>
                <MarkdownView text={option.text} />
              </span>
              {on ? (
                <span className={styles.check} aria-hidden="true">
                  <IconCheck size={20} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
