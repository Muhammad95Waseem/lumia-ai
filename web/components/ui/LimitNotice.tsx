"use client";

import type { ApiError } from "@/lib/api";
import { formatLocal } from "@/lib/format";
import { IconClock } from "@/components/ui/icons";
import styles from "./LimitNotice.module.css";

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** "Limit reached, resets at <local time>". Works when `details.resets_at` is absent. */
export function LimitNotice({ error }: { error: ApiError }) {
  const raw = error.details["resets_at"];
  let when = "";
  if (typeof raw === "string") {
    const tz = browserZone();
    const day = formatLocal(raw, tz, "relative");
    const time = formatLocal(raw, tz, "time");
    if (day && time) when = day === "Today" ? `today at ${time}` : `${day} at ${time}`;
  }
  return (
    <div className={styles.root} role="status">
      <IconClock size={18} />
      <p>
        <strong>Limit reached.</strong> {when ? `You can try again ${when}.` : "Try again later."}
      </p>
    </div>
  );
}
