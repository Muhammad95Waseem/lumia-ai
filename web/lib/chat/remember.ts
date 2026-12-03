import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { asList, asString, isRecord } from "./guards";

export type RememberSection = { title: string; lines: string[] };
export type RememberView = { updatedAt: string | null; sections: RememberSection[] };

function labelOf(key: string): string {
  const spaced = key.replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function scalarText(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null;
}

function linesOfObject(v: unknown): string[] {
  if (!isRecord(v)) return [];
  return Object.entries(v).flatMap(([k, val]) => {
    const t = scalarText(val);
    return t === null ? [] : [`${labelOf(k)}: ${t}`];
  });
}

function linesOfList(v: unknown): string[] {
  return asList(v).flatMap((item) => {
    const t = scalarText(item);
    return t === null ? [] : [t];
  });
}

// CHAT-29: the stored profile in plain language. Only derived signals are stored, never message text.
export function describeProfile(row: unknown): RememberView {
  if (!isRecord(row)) return { updatedAt: null, sections: [] };
  const candidates: RememberSection[] = [
    { title: "Style and depth", lines: linesOfObject(row.style_prefs) },
    { title: "Levels per subject", lines: linesOfObject(row.subject_levels) },
    { title: "Goals", lines: linesOfList(row.goals) },
    { title: "Concepts needing extra help", lines: linesOfList(row.struggle_topics) },
  ];
  return {
    updatedAt: asString(row.updated_at),
    sections: candidates.filter((s) => s.lines.length > 0),
  };
}

export async function fetchLearningProfile(
  client: SupabaseClient<Database>,
): Promise<RememberView> {
  const { data, error } = await client
    .from("learning_profiles")
    .select("style_prefs,goals,subject_levels,struggle_topics,updated_at")
    .maybeSingle();
  if (error) throw new Error("profile_load_failed", { cause: error });
  const row: unknown = data;
  return describeProfile(row);
}
