"use client";
import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/stores/ui";
import { messageOf } from "@/lib/dashboard/messages";

/** Runs one write at a time (double-click protection), refreshes the Server Components after it succeeded. */
export function useAsyncAction() {
  const router = useRouter();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (action: () => Promise<unknown>, success?: string): Promise<boolean> => {
      if (inFlight.current) return false;
      inFlight.current = true;
      setBusy(true);
      setError(null);
      try {
        await action();
        if (success) toast("success", success);
        router.refresh();
        return true;
      } catch (caught) {
        setError(messageOf(caught));
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [router],
  );

  return { busy, error, run, clearError: () => setError(null) };
}
