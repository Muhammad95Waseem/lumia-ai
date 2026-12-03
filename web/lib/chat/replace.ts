import { useQuiz } from "@/lib/stores/quiz";
import { useSandbox } from "@/lib/stores/sandbox";
import type { Mode } from "./types";

export type ReplaceTarget = "task" | "quiz";
export type UnsavedFlags = { sandboxDirty: boolean; quizDirty: boolean };

// Generating a resource of a kind replaces the active one on the server at once, so the Replace/Cancel
// confirmation (SBX-13, QZ-14) is shown before the request is sent.
export function replacementTargets(modes: readonly Mode[], flags: UnsavedFlags): ReplaceTarget[] {
  const out: ReplaceTarget[] = [];
  if (modes.includes("code") && flags.sandboxDirty) out.push("task");
  if (modes.includes("quiz") && flags.quizDirty) out.push("quiz");
  return out;
}

export function replacementMessage(targets: readonly ReplaceTarget[]): string {
  const parts: string[] = [];
  if (targets.includes("task")) parts.push("Your current task and unsaved code will be replaced.");
  if (targets.includes("quiz")) parts.push("Your unfinished quiz will be discarded.");
  return parts.join(" ");
}

export function currentUnsavedFlags(): UnsavedFlags {
  return {
    sandboxDirty: useSandbox.getState().hasUnsavedWork(),
    quizDirty: useQuiz.getState().hasUnsavedWork(),
  };
}
