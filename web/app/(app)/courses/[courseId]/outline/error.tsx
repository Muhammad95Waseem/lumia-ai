"use client";
import { ErrorState } from "@/components/ui/ErrorState";

export default function OutlineError({ error, reset }: { error: Error; reset: () => void }) {
  return <ErrorState error={error} onRetry={reset} />;
}
