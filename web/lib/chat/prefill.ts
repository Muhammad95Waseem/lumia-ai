import { ROUTES } from "@/lib/routes";
import type { Mode } from "./types";
import { normalizeModes, parseMode } from "./modes";

export const MAX_PROMPT_LENGTH = 4000;

// The link other pages use to open the chat with a prompt and a mode already filled in. It never sends (SD3).
export function buildChatPrefillHref(mode: Mode | null, topic: string): string {
  const text = topic.trim().slice(0, MAX_PROMPT_LENGTH);
  const parts: string[] = [];
  if (mode) parts.push(`mode=${mode}`);
  if (text) parts.push(`topic=${encodeURIComponent(text)}`);
  return parts.length === 0 ? ROUTES.chat : `${ROUTES.chat}?${parts.join("&")}`;
}

export type Prefill = { modes: Mode[]; topic: string };

export function parsePrefill(params: { get(name: string): string | null }): Prefill | null {
  const mode = parseMode(params.get("mode"));
  const topic = (params.get("topic") ?? "").trim().slice(0, MAX_PROMPT_LENGTH);
  if (!mode && !topic) return null;
  return { modes: normalizeModes(mode ? [mode] : []), topic };
}
