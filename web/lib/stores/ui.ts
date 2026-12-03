import { create } from "zustand";
import { registerReset } from "@/lib/stores/registry";

export type ToastKind = "info" | "success" | "error";
export type Toast = { id: string; kind: ToastKind; message: string };
export type Theme = "system" | "light" | "dark";

export const THEME_KEY = "lumia-theme";
const MAX_TOASTS = 3;

type UiState = {
  toasts: Toast[];
  sidebarOpen: boolean; // mobile account sheet / menu state
  theme: Theme;
  pushToast: (kind: ToastKind, message: string) => string;
  dismissToast: (id: string) => void;
  setSidebarOpen: (open: boolean) => void;
  setTheme: (theme: Theme) => void;
  syncTheme: () => void;
};

function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
}

function storedTheme(): Theme {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export const useUi = create<UiState>((set) => ({
  toasts: [],
  sidebarOpen: false,
  theme: "system",
  pushToast: (kind, message) => {
    const id = crypto.randomUUID();
    set((s) => ({ toasts: [...s.toasts, { id, kind, message }].slice(-MAX_TOASTS) }));
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setTheme: (theme) => {
    applyTheme(theme);
    try {
      if (theme === "system") window.localStorage.removeItem(THEME_KEY);
      else window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage blocked: the choice still applies for this page view.
    }
    set({ theme });
  },
  /** Called once on the client after mount to read the stored choice. */
  syncTheme: () => set({ theme: storedTheme() }),
}));

// The theme is a device preference, so logout clears only per-user UI state.
registerReset(() => useUi.setState({ toasts: [], sidebarOpen: false }));

export function toast(kind: ToastKind, message: string): void {
  useUi.getState().pushToast(kind, message);
}
