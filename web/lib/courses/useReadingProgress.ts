"use client";
import { useEffect, useRef, useState } from "react";
import { contentFits, readingGateMet, scrollFraction } from "./reading";
import { readScrollFraction, scrollKey, writeSession } from "./session";

type ReadingState = { fits: boolean; fraction: number; dwellSeconds: number };

/**
 * Tracks the scroll container of a reading (UX-4, PRD 6.6.5): restores the saved position, counts the time the tab
 * is visible, and says when "Next" may be enabled. The server still verifies the completion.
 */
export function useReadingProgress(activityId: string, serverFraction: number | null) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ReadingState>({ fits: false, fraction: 0, dwellSeconds: 0 });

  // Synchronises with the DOM scroll container, a ResizeObserver and a timer: all live outside React.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;

    const measure = (): void => {
      const fits = contentFits(element.scrollHeight, element.clientHeight);
      const fraction = scrollFraction(
        element.scrollTop,
        element.scrollHeight,
        element.clientHeight,
      );
      setState((previous) =>
        previous.fits === fits && Math.abs(previous.fraction - fraction) < 0.01
          ? previous
          : { ...previous, fits, fraction: Math.max(previous.fraction, fraction) },
      );
    };
    const onScroll = (): void => {
      measure();
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        writeSession(
          scrollKey(activityId),
          String(scrollFraction(element.scrollTop, element.scrollHeight, element.clientHeight)),
        );
      }, 300);
    };

    const saved = serverFraction ?? readScrollFraction(activityId);
    if (saved !== null) {
      const range = element.scrollHeight - element.clientHeight;
      if (range > 1) element.scrollTop = saved * range;
    }
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", onScroll, { passive: true });
    const dwell = setInterval(() => {
      if (!document.hidden)
        setState((previous) => ({ ...previous, dwellSeconds: previous.dwellSeconds + 1 }));
    }, 1000);

    return () => {
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      clearInterval(dwell);
      observer.disconnect();
      element.removeEventListener("scroll", onScroll);
    };
  }, [activityId, serverFraction]);

  return { ref, met: readingGateMet(state) };
}
