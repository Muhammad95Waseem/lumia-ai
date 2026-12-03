"use client";

import { create } from "zustand";
import { newIdempotencyKey } from "@/lib/api";
import {
  clearPracticeStorage,
  clearQuizAnswers,
  loadQuizAnswers,
  saveQuizAnswers,
} from "@/lib/practice/storage";
import type { Answers } from "@/lib/practice/types";
import { registerReset } from "@/lib/stores/registry";

type QuizEntry = { answers: Answers; submitted: boolean };

type QuizStoreState = {
  activeQuizId: string | null;
  quizzes: Record<string, QuizEntry>;
  submitKeys: Record<string, string>;

  initQuiz: (quizId: string) => Answers;
  setAnswers: (quizId: string, answers: Answers) => void;
  markSubmitted: (quizId: string) => void;
  hasUnsavedWork: () => boolean;
  submitKeyFor: (quizId: string) => string;
  clearSubmitKey: (quizId: string) => void;
  reset: () => void;
};

export const useQuiz = create<QuizStoreState>()((set, get) => ({
  activeQuizId: null,
  quizzes: {},
  submitKeys: {},

  // Selections come back after a refresh from this tab's sessionStorage copy (SD6: not available on a new device).
  initQuiz: (quizId) => {
    const existing = get().quizzes[quizId];
    if (existing) {
      set({ activeQuizId: quizId });
      return existing.answers;
    }
    const answers = loadQuizAnswers(quizId) ?? {};
    set((s) => ({
      activeQuizId: quizId,
      quizzes: { ...s.quizzes, [quizId]: { answers, submitted: false } },
    }));
    return answers;
  },
  setAnswers: (quizId, answers) => {
    const entry = get().quizzes[quizId];
    if (!entry || entry.submitted) return;
    set((s) => ({ quizzes: { ...s.quizzes, [quizId]: { ...entry, answers } } }));
    saveQuizAnswers(quizId, answers);
  },
  markSubmitted: (quizId) => {
    const entry = get().quizzes[quizId];
    if (!entry) return;
    set((s) => ({ quizzes: { ...s.quizzes, [quizId]: { ...entry, submitted: true } } }));
    clearQuizAnswers(quizId);
  },
  // QZ-14: an unfinished attempt exists when something is selected and the quiz is not submitted.
  hasUnsavedWork: () => {
    const { activeQuizId, quizzes } = get();
    const entry = activeQuizId ? quizzes[activeQuizId] : undefined;
    return !!entry && !entry.submitted && Object.values(entry.answers).some((v) => v !== null);
  },
  // One key per quiz until it succeeds, so a double click or a retry after a network error scores once.
  submitKeyFor: (quizId) => {
    const existing = get().submitKeys[quizId];
    if (existing) return existing;
    const key = newIdempotencyKey();
    set((s) => ({ submitKeys: { ...s.submitKeys, [quizId]: key } }));
    return key;
  },
  clearSubmitKey: (quizId) =>
    set((s) => ({
      submitKeys: Object.fromEntries(Object.entries(s.submitKeys).filter(([k]) => k !== quizId)),
    })),
  reset: () => {
    clearPracticeStorage();
    set({ activeQuizId: null, quizzes: {}, submitKeys: {} });
  },
}));

registerReset(() => useQuiz.getState().reset());
