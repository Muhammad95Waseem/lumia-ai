import type { components } from "@/lib/api-types";
import type { Mode } from "./types";

type Limits = components["schemas"]["LimitsResponse"];
type Window = components["schemas"]["LimitWindow"];

const ACTIVITY_FOR_MODE: Record<Mode, string> = {
  code: "task_gen",
  quiz: "quiz_gen",
  course: "course_gen",
};
const NOUNS = new Map([
  ["chat", "messages"],
  ["task_gen", "coding task generations"],
  ["quiz_gen", "quiz generations"],
  ["course_gen", "course generations"],
]);

export type QuotaView = { blocked: boolean; text: string | null };

// AI-7: within 20% of a limit the remaining count is shown; at the limit the action is disabled with the reset time.
// `formatTime` turns an ISO time into the user's local time.
export function quotaView(
  limits: Limits | null,
  modes: readonly Mode[],
  formatTime: (iso: string) => string,
): QuotaView {
  if (!limits) return { blocked: false, text: null };
  const keys = ["chat", ...modes.map((m) => ACTIVITY_FOR_MODE[m])];
  let worst: { key: string; scope: "today" | "this week"; w: Window } | null = null;
  for (const key of keys) {
    const a = limits.activities[key];
    if (!a) continue;
    for (const [scope, w] of [
      ["today", a.daily],
      ["this week", a.weekly],
    ] as const) {
      if (!w || w.limit <= 0) continue;
      if (!worst || w.remaining / w.limit < worst.w.remaining / worst.w.limit)
        worst = { key, scope, w };
    }
  }
  if (!worst) return { blocked: false, text: null };
  const { key, scope, w } = worst;
  const noun = NOUNS.get(key) ?? "uses";
  if (w.remaining <= 0) {
    const when = formatTime(w.resets_at);
    const prefix = scope === "today" ? "Daily limit reached" : "Weekly limit reached";
    return { blocked: true, text: `${prefix} for ${noun}. Resets at ${when} (your time).` };
  }
  if (w.remaining / w.limit <= 0.2)
    return { blocked: false, text: `${w.remaining} of ${w.limit} ${noun} left ${scope}.` };
  return { blocked: false, text: null };
}
