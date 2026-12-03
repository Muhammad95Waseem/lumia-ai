"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { components } from "@/lib/api-types";

type Limits = components["schemas"]["LimitsResponse"];

// The remaining allowances need the user's token, so they are read here, on mount and after each finished turn.
export function useLimits(refreshKey: number): Limits | null {
  const [limits, setLimits] = useState<Limits | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<Limits>("/v1/limits", { signal: controller.signal })
      .then(setLimits)
      .catch(() => undefined); // the notice is a convenience; the server enforces the limit anyway
    return () => controller.abort();
  }, [refreshKey]);
  return limits;
}
