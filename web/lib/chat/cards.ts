import { asNumber, asString } from "./guards";
import type { ResourceCard } from "./types";

const LANGUAGES = new Map([
  ["python", "Python"],
  ["cpp", "C++"],
  ["java", "Java"],
]);

// "Python", "10 questions": read from the card summary when the server provided them (BR-1: metadata only).
export function cardSubtitle(card: ResourceCard): string | null {
  if (card.kind === "task") {
    const lang = asString(card.summary.language);
    return lang ? (LANGUAGES.get(lang) ?? null) : null;
  }
  if (card.kind === "quiz") {
    const n = asNumber(card.summary.question_count) ?? asNumber(card.summary.count);
    return n === null ? null : `${n} ${n === 1 ? "question" : "questions"}`;
  }
  return null;
}

export const OPEN_LABELS = {
  task: "Open in Sandbox",
  quiz: "Open Quiz",
  course: "Open Course",
} as const;
export const KIND_CAPTIONS = { task: "Coding task", quiz: "Quiz", course: "Course" } as const;

export function isTemporary(card: ResourceCard): boolean {
  return card.kind !== "course";
}

export function dedupeCards(cards: readonly ResourceCard[]): ResourceCard[] {
  const seen = new Set<string>();
  return cards.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}
