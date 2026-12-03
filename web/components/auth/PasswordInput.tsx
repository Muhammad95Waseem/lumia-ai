"use client";

import { useId, useState } from "react";
import { IconCheck, IconX } from "@/components/ui/icons";
import { TextInput, type TextInputProps } from "@/components/ui/TextInput";
import { passwordChecks } from "@/lib/validation";
import styles from "./Auth.module.css";

/** Masked by default with a Show/Hide toggle; never trimmed (AUTH-S2). With `showChecklist`, the
 * live requirements list sits under the field (AUTH-S3). Works as the direct child of `Field`. */
export function PasswordInput({
  showChecklist = false,
  value,
  ...rest
}: Omit<TextInputProps, "type"> & { showChecklist?: boolean; value: string }) {
  const [shown, setShown] = useState(false);
  const fallbackId = useId();
  const id = rest.id ?? fallbackId;
  const reqId = `${id}-reqs`;
  const describedBy = [rest["aria-describedby"], showChecklist ? reqId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div>
      <div className={styles.passwordWrap}>
        <TextInput
          {...rest}
          id={id}
          value={value}
          type={shown ? "text" : "password"}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
        />
        <button
          type="button"
          className={styles.toggle}
          aria-pressed={shown}
          aria-controls={id}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? "Hide" : "Show"}
          <span className="visually-hidden"> password</span>
        </button>
      </div>
      {showChecklist ? (
        <ul id={reqId} className={styles.checklist} aria-label="Password requirements">
          {passwordChecks(value).map((c) => (
            <li key={c.id} className={c.ok ? styles.met : styles.unmet}>
              {c.ok ? <IconCheck size={16} /> : <IconX size={16} />}
              <span>{c.label}</span>
              <span className="visually-hidden">{c.ok ? " (met)" : " (not met)"}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
