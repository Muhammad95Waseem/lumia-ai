"use client";
import { create } from "zustand";
import { registerReset } from "@/lib/stores/registry";

// UI state only (TD §6.3). One host component renders the reminder modal for the whole Dashboard.
export type ReminderModalState =
  { mode: "add"; deadline: string | null } | { mode: "edit"; id: string } | null;

type DashboardUi = {
  reminderModal: ReminderModalState;
  openAddReminder: (deadline?: string) => void;
  openEditReminder: (id: string) => void;
  closeReminderModal: () => void;
  reset: () => void;
};

export const useDashboardUi = create<DashboardUi>()((set) => ({
  reminderModal: null,
  openAddReminder: (deadline) =>
    set({ reminderModal: { mode: "add", deadline: deadline ?? null } }),
  openEditReminder: (id) => set({ reminderModal: { mode: "edit", id } }),
  closeReminderModal: () => set({ reminderModal: null }),
  reset: () => set({ reminderModal: null }),
}));

registerReset(() => useDashboardUi.getState().reset());
