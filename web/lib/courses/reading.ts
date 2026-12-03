// Pure rules for completing a reading (PRD 6.6.5). The server still verifies the completion.
export const MIN_DWELL_SECONDS = 5;
export const SCROLL_END_FRACTION = 0.9;

export function contentFits(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight <= clientHeight + 1;
}

export function scrollFraction(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const range = scrollHeight - clientHeight;
  if (range <= 1) return 1;
  return Math.min(1, Math.max(0, scrollTop / range));
}

/** Short readings need a 5 s dwell; long readings need >= 90% scroll. */
export function readingGateMet(input: {
  fits: boolean;
  fraction: number;
  dwellSeconds: number;
}): boolean {
  return input.fits
    ? input.dwellSeconds >= MIN_DWELL_SECONDS
    : input.fraction >= SCROLL_END_FRACTION;
}
