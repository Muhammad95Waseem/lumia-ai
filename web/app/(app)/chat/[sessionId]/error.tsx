"use client";

import { ErrorState } from "@/components/ui/ErrorState";

export default function ChatSessionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorState error={error} onRetry={reset} />;
}
