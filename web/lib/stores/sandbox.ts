"use client";

import { create } from "zustand";
import { newIdempotencyKey } from "@/lib/api";
import { clearPracticeStorage, loadEditorText, saveEditorText } from "@/lib/practice/storage";
import type { Language } from "@/lib/practice/types";
import { registerReset } from "@/lib/stores/registry";

type EditorEntry = {
  scope: "standalone" | "course";
  language: Language;
  starter: string;
  text: string;
  submittedText: string | null;
};

type SandboxState = {
  activeTaskId: string | null;
  editors: Record<string, EditorEntry>;
  pendingSubmit: { taskId: string; source: string; key: string } | null;
  fontSize: number;
  // Set by the page when the task was replaced elsewhere: the editor goes read-only (EPH-5).
  replaced: boolean;
  // Bumped when a call says the task no longer exists; the page then re-reads the active task.
  goneTick: number;

  initEditor: (args: {
    taskId: string;
    scope: EditorEntry["scope"];
    language: Language;
    starter: string;
    initialSource?: string | null;
  }) => string;
  setText: (taskId: string, text: string) => void;
  markSubmitted: (taskId: string, text: string) => void;
  hasUnsavedWork: () => boolean;
  submitKeyFor: (taskId: string, source: string) => string;
  clearSubmitKey: () => void;
  setFontSize: (px: number) => void;
  setReplaced: (replaced: boolean) => void;
  bumpGone: () => void;
  reset: () => void;
};

export const MIN_FONT = 12;
export const MAX_FONT = 20;
const DEFAULT_FONT = 14;

// Typing writes to sessionStorage after a short pause, so a refresh keeps the code (UX-14).
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function scheduleSave(taskId: string, text: string): void {
  clearTimeout(timers.get(taskId));
  timers.set(
    taskId,
    setTimeout(() => {
      timers.delete(taskId);
      saveEditorText(taskId, text);
    }, 400),
  );
}
function cancelSaves(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}

export const useSandbox = create<SandboxState>()((set, get) => ({
  activeTaskId: null,
  editors: {},
  pendingSubmit: null,
  fontSize: DEFAULT_FONT,
  replaced: false,
  goneTick: 0,

  // Text priority: what this tab already holds, then this tab's saved copy, then a server draft, then the starter code.
  initEditor: ({ taskId, scope, language, starter, initialSource }) => {
    const existing = get().editors[taskId];
    if (existing) {
      set({ activeTaskId: taskId });
      return existing.text;
    }
    const text = loadEditorText(taskId) ?? initialSource ?? starter;
    set((s) => ({
      activeTaskId: taskId,
      editors: { ...s.editors, [taskId]: { scope, language, starter, text, submittedText: null } },
    }));
    return text;
  },
  setText: (taskId, text) => {
    const entry = get().editors[taskId];
    if (!entry || entry.text === text) return;
    set((s) => ({ editors: { ...s.editors, [taskId]: { ...entry, text } } }));
    scheduleSave(taskId, text);
  },
  markSubmitted: (taskId, text) => {
    const entry = get().editors[taskId];
    if (!entry) return;
    set((s) => ({ editors: { ...s.editors, [taskId]: { ...entry, submittedText: text } } }));
  },
  // SBX-13: the code differs from the boilerplate and has not been submitted since the last change.
  hasUnsavedWork: () => {
    const { activeTaskId, editors } = get();
    const entry = activeTaskId ? editors[activeTaskId] : undefined;
    return (
      !!entry &&
      entry.scope === "standalone" &&
      entry.text !== entry.starter &&
      entry.text !== entry.submittedText
    );
  },
  // The same code resubmitted after a network failure reuses the key; changed code gets a new one (EPH-6).
  submitKeyFor: (taskId, source) => {
    const pending = get().pendingSubmit;
    if (pending && pending.taskId === taskId && pending.source === source) return pending.key;
    const key = newIdempotencyKey();
    set({ pendingSubmit: { taskId, source, key } });
    return key;
  },
  clearSubmitKey: () => set({ pendingSubmit: null }),
  setFontSize: (px) => set({ fontSize: Math.min(MAX_FONT, Math.max(MIN_FONT, Math.round(px))) }),
  setReplaced: (replaced) => set({ replaced }),
  bumpGone: () => set((s) => ({ goneTick: s.goneTick + 1 })),
  reset: () => {
    cancelSaves();
    clearPracticeStorage();
    set({
      activeTaskId: null,
      editors: {},
      pendingSubmit: null,
      fontSize: DEFAULT_FONT,
      replaced: false,
      goneTick: 0,
    });
  },
}));

registerReset(() => useSandbox.getState().reset());
