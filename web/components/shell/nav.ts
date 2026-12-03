import type { ComponentType } from "react";
import {
  IconBook,
  IconChart,
  IconChat,
  IconCode,
  IconDashboard,
  IconQuiz,
  type IconProps,
} from "@/components/ui/icons";
import { ROUTES } from "@/lib/routes";

export type NavItem = { href: string; label: string; Icon: ComponentType<IconProps> };

/** NAV-2: fixed order. Labels follow the PRD wireframes. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: ROUTES.chat, label: "Chatbox", Icon: IconChat },
  { href: ROUTES.sandbox, label: "Sandbox", Icon: IconCode },
  { href: ROUTES.quiz, label: "Quiz", Icon: IconQuiz },
  { href: ROUTES.dashboard, label: "Dashboard", Icon: IconDashboard },
  { href: ROUTES.analysis, label: "Analysis", Icon: IconChart },
  { href: ROUTES.courses, label: "Course", Icon: IconBook },
];

/** NAV-4: `/courses/*` highlights Course. */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
