import type { ReactNode } from "react";
import { IconCheck, IconInfo, IconWarning } from "@/components/ui/icons";
import { cx } from "@/components/ui/cx";
import styles from "./Auth.module.css";

/** Form-level message. Errors use role="alert", the rest role="status", so each is announced
 * (AUTH-S10). Icon plus text, never colour alone. */
export function FormBanner({
  kind,
  children,
}: {
  kind: "error" | "success" | "info";
  children: ReactNode;
}) {
  const Icon = kind === "success" ? IconCheck : kind === "error" ? IconWarning : IconInfo;
  return (
    <div className={cx(styles.banner, styles[kind])} role={kind === "error" ? "alert" : "status"}>
      <Icon size={18} />
      <div>{children}</div>
    </div>
  );
}
