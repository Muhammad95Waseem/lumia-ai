"use client";
import { create } from "zustand";
import { registerReset } from "@/lib/stores/registry";

// UI state only (TD §6.3): which outline modules the student collapsed. Server data never lives here.
type CoursesUi = {
  collapsedModules: Record<string, boolean>;
  toggleModule: (moduleId: string) => void;
  reset: () => void;
};

export const useCoursesUi = create<CoursesUi>()((set) => ({
  collapsedModules: {},
  toggleModule: (moduleId) =>
    set((state) => ({
      collapsedModules: {
        ...state.collapsedModules,
        [moduleId]: !state.collapsedModules[moduleId],
      },
    })),
  reset: () => set({ collapsedModules: {} }),
}));

registerReset(() => useCoursesUi.getState().reset());
