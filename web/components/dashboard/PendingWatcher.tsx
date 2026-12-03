"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** While topic matching is pending, re-reads the Server Components every 3 s on a visible tab (DSH-T4). */
export function PendingWatcher({ active }: { active: boolean }) {
  const router = useRouter();
  // Synchronises with a timer, which lives outside React; it stops when matching ends, on unmount and on hidden tabs.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
