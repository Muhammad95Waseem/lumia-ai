"use client";
import { useRef } from "react";
import { Field } from "@/components/ui/Field";
import { IconButton } from "@/components/ui/IconButton";
import { TextInput } from "@/components/ui/TextInput";
import { IconCalendar } from "@/components/ui/icons";
import { formatDmy, parseDmy } from "@/lib/dashboard/dates";
import styles from "./dashboard.module.css";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error: string | null;
};

/** DD/MM/YYYY text field with a native date picker button (W-19). Typing stays possible on every device. */
export function DateField({ label, value, onChange, onBlur, error }: Props) {
  const picker = useRef<HTMLInputElement>(null);

  function openPicker(): void {
    const input = picker.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      input.focus();
    }
  }

  return (
    <Field label={label} {...(error ? { error } : {})}>
      <div className={styles.dateRow}>
        <TextInput
          inputMode="numeric"
          autoComplete="off"
          placeholder="DD/MM/YYYY"
          value={value}
          invalid={error !== null}
          onChange={(event) => onChange(event.target.value)}
          {...(onBlur ? { onBlur } : {})}
        />
        <IconButton
          label={`Pick ${label.toLowerCase()} from a calendar`}
          icon={<IconCalendar size={18} />}
          variant="ghost"
          onClick={openPicker}
        />
        <input
          ref={picker}
          type="date"
          className={styles.hiddenDate}
          tabIndex={-1}
          aria-hidden="true"
          value={parseDmy(value) ?? ""}
          onChange={(event) => {
            if (event.target.value) onChange(formatDmy(event.target.value));
          }}
        />
      </div>
    </Field>
  );
}
