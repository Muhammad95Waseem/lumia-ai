import { asList } from "./guards";
import type { Mode } from "./types";

export const MODE_ORDER: readonly Mode[] = ["course", "quiz", "code"];
export const COURSE_BLOCKED_HINT = "Course can’t be combined with Code or Quiz.";

const LABELS: Record<Mode, string> = { course: "Course", quiz: "Quiz", code: "Code" };
const SUMMARY_WORDS: Record<Mode, string> = { code: "coding task", quiz: "quiz", course: "course" };
const SUMMARY_ORDER: readonly Mode[] = ["code", "quiz", "course"];

export function modeLabel(mode: Mode): string {
  return LABELS[mode];
}

export function parseMode(v: unknown): Mode | null {
  return v === "code" || v === "quiz" || v === "course" ? v : null;
}

export function parseModes(v: unknown): Mode[] {
  const out: Mode[] = [];
  for (const item of asList(v)) {
    const m = parseMode(item);
    if (m && !out.includes(m)) out.push(m);
  }
  return sortModes(out);
}

export function sortModes(modes: readonly Mode[]): Mode[] {
  return MODE_ORDER.filter((m) => modes.includes(m));
}

// Course is exclusive: it disables Code and Quiz, and either of them disables Course (CHAT-10, CHAT-11).
export function isModeDisabled(mode: Mode, active: readonly Mode[]): boolean {
  if (mode === "course") return active.includes("code") || active.includes("quiz");
  return active.includes("course");
}

export function toggleMode(active: readonly Mode[], mode: Mode): Mode[] {
  if (active.includes(mode)) return sortModes(active.filter((m) => m !== mode));
  if (isModeDisabled(mode, active)) return sortModes(active);
  return sortModes([...active, mode]);
}

// For modes that come from outside the toggles (a URL, a server offer): never return an illegal combination.
export function normalizeModes(modes: readonly Mode[]): Mode[] {
  const sorted = sortModes(modes);
  return sorted.includes("course") && sorted.length > 1 ? ["course"] : sorted;
}

export function summaryLine(active: readonly Mode[]): string | null {
  const words = SUMMARY_ORDER.filter((m) => active.includes(m)).map((m) => SUMMARY_WORDS[m]);
  return words.length === 0 ? null : `Will generate: ${words.join(" + ")}`;
}

export function offerLabel(modes: readonly Mode[]): string {
  const words = SUMMARY_ORDER.filter((m) => modes.includes(m)).map((m) => SUMMARY_WORDS[m]);
  return words.length === 0 ? "Generate this?" : `Generate this ${words.join(" and ")}?`;
}

// "Code + Quiz": the modes used in a conversation, shown as a chip in the header.
export function chipLabel(modes: readonly Mode[]): string | null {
  const labels = SUMMARY_ORDER.filter((m) => modes.includes(m)).map((m) => LABELS[m]);
  return labels.length === 0 ? null : labels.join(" + ");
}
