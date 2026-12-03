"use client";

import { useRef, type KeyboardEvent } from "react";
import { IconCheck } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import styles from "./Segmented.module.css";

export function Segmented({
  options,
  value,
  onChange,
  "aria-label": ariaLabel,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  "aria-label": string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number): void {
    let next = index;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (index + 1) % options.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
      next = (index - 1 + options.length) % options.length;
    else return;
    e.preventDefault();
    const opt = options[next];
    if (opt) onChange(opt.value);
    refs.current[next]?.focus();
  }

  return (
    <div className={styles.group} role="radiogroup" aria-label={ariaLabel}>
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            className={cx(styles.option, selected && styles.selected)}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {selected ? <IconCheck size={16} /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
