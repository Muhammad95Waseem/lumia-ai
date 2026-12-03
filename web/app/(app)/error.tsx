"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/ui/ErrorState";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("app_route_error", error.digest ?? "no-digest");
  }, [error]);
  return <ErrorState error={error} onRetry={reset} />;
}
