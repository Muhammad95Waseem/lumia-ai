import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode,
} from "react";
import { IconWarning } from "@/components/ui/icons";
import styles from "./Field.module.css";

/** Wires label, hint and error to the control inside. The control keeps its own id when it has one. */
export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
}) {
  const autoId = useId();
  const only = Children.count(children) === 1 ? Children.toArray(children)[0] : null;
  const childProps = only && isValidElement(only) ? (only.props as Record<string, unknown>) : null;
  const id = typeof childProps?.id === "string" ? childProps.id : autoId;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");

  let control: ReactNode = children;
  if (only && isValidElement(only)) {
    const extra: Record<string, unknown> = { id };
    if (describedBy) extra["aria-describedby"] = describedBy;
    if (error) extra["aria-invalid"] = true;
    // Kit controls take `invalid`; native elements must not receive an unknown attribute.
    if (error && typeof only.type !== "string") extra.invalid = true;
    control = cloneElement(only as ReactElement<Record<string, unknown>>, extra);
  }

  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {control}
      {hint ? (
        <p className={styles.hint} id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} id={errorId} role="alert">
          <IconWarning size={16} />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
