"use client";

import { create } from "zustand";
import { abortAllTurns } from "@/lib/chat/controllers";
import { normalizeModes, toggleMode } from "@/lib/chat/modes";
import { newTurn, turnReducer, type Turn, type TurnAction } from "@/lib/chat/turn";
import type { ModeError } from "@/lib/chat/events";
import type { AppErrorInfo } from "@/lib/chat/errors";
import type { Mode, ResourceCard } from "@/lib/chat/types";
import { newIdempotencyKey } from "@/lib/api";
import { registerReset } from "@/lib/stores/registry";

// Per-conversation state of the "generate" calls made from Retry and the offer button.
export type GenState = {
  busy: Mode[];
  resolved: Mode[];
  errors: Partial<Record<Mode, ModeError>>;
  cards: ResourceCard[];
};
const EMPTY_GEN: GenState = { busy: [], resolved: [], errors: {}, cards: [] };

// UI state only (TD 6.3): toggles, the prompt being typed, the reply being received, flags.
// Conversations and messages are read through Supabase, never copied here.
type ChatState = {
  modes: Mode[];
  draft: string;
  activeSessionId: string | null;
  turns: Record<string, Turn>;
  unread: Record<string, true>;
  // One client_message_id per (session, mode) retry, so a double-clicked Retry creates one resource (CHAT-16).
  retryIds: Record<string, string>;
  gen: Record<string, GenState>;
  historyCollapsed: boolean;
  drawerOpen: boolean;

  genStart: (sessionId: string, modes: readonly Mode[]) => boolean;
  genDone: (
    sessionId: string,
    modes: readonly Mode[],
    outcome: { cards: ResourceCard[]; errors: ModeError[] },
  ) => void;
  genFailed: (sessionId: string, modes: readonly Mode[], error: AppErrorInfo) => void;
  toggleMode: (mode: Mode) => void;
  setModes: (modes: readonly Mode[]) => void;
  setDraft: (text: string) => void;
  restoreDraft: (text: string) => void;
  setActiveSession: (id: string | null) => void;
  adoptSession: (id: string) => void;
  newChat: () => void;

  startTurn: (
    key: string,
    input: { sessionId: string | null; clientMessageId: string; content: string; modes: Mode[] },
  ) => void;
  dispatchTurn: (key: string, action: TurnAction) => void;
  rekeyTurn: (from: string, sessionId: string) => void;
  clearTurn: (key: string) => void;

  markUnread: (sessionId: string) => void;
  retryIdFor: (sessionId: string, mode: Mode) => string;
  clearRetryId: (sessionId: string, mode: Mode) => void;
  toggleHistory: () => void;
  setDrawer: (open: boolean) => void;
  reset: () => void;
};

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

type InitialState = Pick<
  ChatState,
  | "modes"
  | "draft"
  | "activeSessionId"
  | "turns"
  | "unread"
  | "retryIds"
  | "gen"
  | "historyCollapsed"
  | "drawerOpen"
>;

const initial: InitialState = {
  modes: [],
  draft: "",
  activeSessionId: null,
  turns: {},
  unread: {},
  retryIds: {},
  gen: {},
  historyCollapsed: false,
  drawerOpen: false,
};

export const useChat = create<ChatState>()((set, get) => ({
  ...initial,

  toggleMode: (mode) => set((s) => ({ modes: toggleMode(s.modes, mode) })),
  setModes: (modes) => set({ modes: normalizeModes(modes) }),
  setDraft: (text) => set({ draft: text }), // never truncated: an over-long prompt is rejected with guidance (CHAT-1)
  restoreDraft: (text) => set((s) => (s.draft === "" ? { draft: text } : s)),

  // Opening another chat resets the toggles: a reopened chat starts all-off (CHAT-10).
  setActiveSession: (id) =>
    set((s) => {
      if (s.activeSessionId === id) return s;
      const unread = { ...s.unread };
      if (id) delete unread[id];
      return { activeSessionId: id, modes: [], draft: "", unread, drawerOpen: false };
    }),
  adoptSession: (id) => set({ activeSessionId: id }),
  newChat: () => set({ activeSessionId: null, modes: [], draft: "", drawerOpen: false }),

  startTurn: (key, input) =>
    set((s) => ({ turns: { ...s.turns, [key]: newTurn({ key, ...input }) }, draft: "" })),
  dispatchTurn: (key, action) =>
    set((s) => {
      const turn = s.turns[key];
      if (!turn) return s;
      const next = turnReducer(turn, action);
      return next === turn ? s : { turns: { ...s.turns, [key]: next } };
    }),
  rekeyTurn: (from, sessionId) =>
    set((s) => {
      const turn = s.turns[from];
      if (!turn) return s;
      return {
        turns: { ...without(s.turns, from), [sessionId]: { ...turn, key: sessionId, sessionId } },
      };
    }),
  clearTurn: (key) =>
    set((s) => {
      return key in s.turns ? { turns: without(s.turns, key) } : s;
    }),

  genStart: (sessionId, modes) => {
    const current = get().gen[sessionId] ?? EMPTY_GEN;
    if (modes.some((m) => current.busy.includes(m))) return false; // a double click must start one request
    const errors = { ...current.errors };
    for (const m of modes) delete errors[m];
    set((s) => ({
      gen: { ...s.gen, [sessionId]: { ...current, busy: [...current.busy, ...modes], errors } },
    }));
    return true;
  },
  genDone: (sessionId, modes, outcome) =>
    set((s) => {
      const current = s.gen[sessionId] ?? EMPTY_GEN;
      const made = new Set(outcome.cards.map((c) => (c.kind === "task" ? "code" : c.kind)));
      const errors = { ...current.errors };
      for (const e of outcome.errors) for (const m of e.mode ? [e.mode] : modes) errors[m] = e;
      return {
        gen: {
          ...s.gen,
          [sessionId]: {
            busy: current.busy.filter((m) => !modes.includes(m)),
            resolved: [...new Set([...current.resolved, ...modes.filter((m) => made.has(m))])],
            errors,
            cards: [
              ...current.cards,
              ...outcome.cards.filter((c) => !current.cards.some((x) => x.id === c.id)),
            ],
          },
        },
      };
    }),
  genFailed: (sessionId, modes, error) =>
    set((s) => {
      const current = s.gen[sessionId] ?? EMPTY_GEN;
      const errors = { ...current.errors };
      for (const m of modes) errors[m] = { mode: m, code: error.code, message: error.message };
      return {
        gen: {
          ...s.gen,
          [sessionId]: { ...current, busy: current.busy.filter((m) => !modes.includes(m)), errors },
        },
      };
    }),
  markUnread: (sessionId) => set((s) => ({ unread: { ...s.unread, [sessionId]: true } })),
  retryIdFor: (sessionId, mode) => {
    const k = `${sessionId}:${mode}`;
    const existing = get().retryIds[k];
    if (existing) return existing;
    const id = newIdempotencyKey();
    set((s) => ({ retryIds: { ...s.retryIds, [k]: id } }));
    return id;
  },
  clearRetryId: (sessionId, mode) =>
    set((s) => {
      return { retryIds: without(s.retryIds, `${sessionId}:${mode}`) };
    }),
  toggleHistory: () => set((s) => ({ historyCollapsed: !s.historyCollapsed })),
  setDrawer: (open) => set({ drawerOpen: open }),
  reset: () => {
    abortAllTurns();
    set({ ...initial });
  },
}));

registerReset(() => useChat.getState().reset());
