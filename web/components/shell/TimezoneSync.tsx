"use client";

import { useEffect } from "react";
import { api } from "@/lib/api";
import type { components } from "@/lib/api-types";
import { toast } from "@/lib/stores/ui";

type ProfileUpdate = components["schemas"]["ProfileUpdate"];
const TZ_PATTERN = /^[A-Za-z0-9_+/-]{1,64}$/;

/**
 * AUTH-P2: the browser's IANA timezone is stored when it differs from the profile, with a
 * dismissible notice. Past events keep their own `local_date`. Renders nothing.
 */
export function TimezoneSync({ profileTimezone }: { profileTimezone: string }) {
  useEffect(() => {
    let tz = "";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!tz || tz === profileTimezone || !TZ_PATTERN.test(tz)) return;
    // One attempt per tab and zone, so a failing API cannot cause a retry loop.
    const key = `lumia:tz-sync:${tz}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      /* storage blocked: still try once per mount */
    }
    const body: ProfileUpdate = { timezone: tz };
    void api("/v1/profile", { method: "PATCH", body }).then(
      () => toast("info", `Timezone updated to ${tz}`),
      () => undefined,
    );
  }, [profileTimezone]);
  return null;
}
