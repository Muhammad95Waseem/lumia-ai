import { buildChatPrefillHref } from "@/lib/chat/prefill";
import type { QuizResult, QuizResultItem, QuizView } from "./types";

export type TopicScore = { topic: string; correct: number; total: number; percent: number };

// Display only: it regroups the server's per-question verdicts by topic. Scores and the percentage are never recomputed.
export function topicBreakdown(quiz: QuizView, result: QuizResult): TopicScore[] {
  const verdicts = new Map(result.items.map((item) => [item.question_id, item.correct]));
  const totals = new Map<string, { correct: number; total: number }>();
  for (const q of quiz.questions) {
    if (!q.topic) continue;
    const entry = totals.get(q.topic) ?? { correct: 0, total: 0 };
    entry.total += 1;
    if (verdicts.get(q.id) === true) entry.correct += 1;
    totals.set(q.topic, entry);
  }
  return [...totals.entries()].map(([topic, { correct, total }]) => ({
    topic,
    correct,
    total,
    percent: total === 0 ? 0 : Math.round((correct / total) * 100),
  }));
}

// QZ-13: one wrong answer is not a weakness. A topic counts as weak with two or more misses, or when half or more
// of at least two of its questions were missed.
export function weakTopics(breakdown: readonly TopicScore[]): string[] {
  return breakdown
    .filter((t) => {
      const missed = t.total - t.correct;
      return missed >= 2 || (t.total >= 2 && missed / t.total >= 0.5);
    })
    .map((t) => t.topic);
}

export type ReviewStatus = "correct" | "incorrect" | "unanswered";

export type ReviewRow = {
  number: number;
  questionId: string;
  prompt: string;
  status: ReviewStatus;
  selected: { id: string; label: string; text: string } | null;
  correct: { id: string; label: string; text: string } | null;
  explanation: string;
};

const LETTERS = ["A", "B", "C", "D"];

export function reviewStatus(item: QuizResultItem): ReviewStatus {
  if (item.selected === null) return "unanswered";
  return item.correct ? "correct" : "incorrect";
}

// Question text, your answer and the correct answer for the results screen (QZ-12). The key and the explanation
// come from the result only, so they appear after submission and never before (QZ-4).
export function reviewRows(quiz: QuizView, result: QuizResult): ReviewRow[] {
  const items = new Map(result.items.map((i) => [i.question_id, i]));
  return quiz.questions.flatMap((q, index) => {
    const item = items.get(q.id);
    if (!item) return [];
    const describe = (id: string | null) => {
      if (id === null) return null;
      const at = q.options.findIndex((o) => o.id === id);
      const option = q.options[at];
      return option ? { id, label: LETTERS[at] ?? String(at + 1), text: option.text } : null;
    };
    return [
      {
        number: index + 1,
        questionId: q.id,
        prompt: q.prompt,
        status: reviewStatus(item),
        selected: describe(item.selected),
        correct: describe(item.correct_option_id),
        explanation: item.explanation,
      },
    ];
  });
}

export function scoreLine(result: Pick<QuizResult, "correct" | "total">): string {
  return `${result.correct} of ${result.total} correct`;
}

export function countsLine(
  result: Pick<QuizResult, "correct" | "incorrect" | "unanswered">,
): string {
  return `${result.correct} correct · ${result.incorrect} incorrect · ${result.unanswered} unanswered`;
}

// "Generate a quiz on weak areas" and "Review in Chat" open the chat with a prompt that is filled in and never sent.
export function weakAreasQuizHref(topics: readonly string[], fallbackTitle: string): string {
  const subject = topics.length > 0 ? topics.join(", ") : fallbackTitle;
  return buildChatPrefillHref("quiz", `Quiz me on ${subject}`);
}

export function reviewInChatHref(topics: readonly string[], fallbackTitle: string): string {
  const subject = topics.length > 0 ? topics.join(", ") : fallbackTitle;
  return buildChatPrefillHref(null, `Help me review ${subject}`);
}
