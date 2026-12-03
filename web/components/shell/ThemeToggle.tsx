"use client";

import { useUi, type Theme } from "@/lib/stores/ui";
import { IconMoon, IconSettings, IconSun } from "@/components/ui/icons";

const NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

/** Cycles System, Light, Dark. A manual choice is stored in localStorage (try/catch inside the store). */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const Icon = theme === "dark" ? IconMoon : theme === "light" ? IconSun : IconSettings;
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      {...(className ? { className } : {})}
      onClick={() => setTheme(NEXT[theme])}
    >
      <Icon size={18} />
      <span>Theme: {LABEL[theme]}</span>
    </button>
  );
}
