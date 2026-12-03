// Server-side reads through RLS. Scores, levels and counts are server data and are never recomputed here.
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getString, oneOf, rowsOf, throwIfError } from "@/lib/courses/rows";
import { monthBounds, parseDay } from "./heatmap";
import { parseAction } from "./insights";
import { parseSnapshot, thirtyDaysBefore } from "./radar";
import type { ActivityDay, InsightFeedback, InsightRow, RadarSnapshot } from "./types";

const FEEDBACK = ["helpful", "not_helpful"] as const satisfies readonly InsightFeedback[];

export const loadRadar = cache(
  async (): Promise<{ latest: RadarSnapshot | null; baseline: RadarSnapshot | null }> => {
    const db = await createClient();
    const latestResult = await db
      .from("radar_snapshots")
      .select("id,taken_at,scores,evidence_counts")
      .order("taken_at", { ascending: false })
      .limit(1);
    throwIfError(latestResult.error, "your skill radar");
    const latestRow = rowsOf(latestResult.data)[0];
    const latest = latestRow ? parseSnapshot(latestRow) : null;
    if (!latest) return { latest: null, baseline: null };

    // The newest snapshot taken at least 30 days before the latest one (ANL-R3). A failed read only hides the delta.
    const baselineResult = await db
      .from("radar_snapshots")
      .select("id,taken_at,scores,evidence_counts")
      .lte("taken_at", thirtyDaysBefore(latest.takenAt))
      .order("taken_at", { ascending: false })
      .limit(1);
    const baselineRow = baselineResult.error ? undefined : rowsOf(baselineResult.data)[0];
    return { latest, baseline: baselineRow ? parseSnapshot(baselineRow) : null };
  },
);

export const loadLatestInsight = cache(async (): Promise<InsightRow | null> => {
  const db = await createClient();
  const { data, error } = await db
    .from("tutor_insights")
    .select("id,local_date,text,action,evidence_ref,feedback")
    .order("local_date", { ascending: false })
    .limit(1);
  throwIfError(error, "your Tutor Insights");
  const row = rowsOf(data)[0];
  if (!row) return null;
  const id = getString(row, "id");
  const localDate = getString(row, "local_date");
  const text = getString(row, "text");
  if (id === null || localDate === null || text === null) return null;
  const ref = row["evidence_ref"];
  return {
    id,
    localDate,
    text,
    action: parseAction(getString(row, "action")),
    evidenceRef:
      typeof ref === "object" && ref !== null && !Array.isArray(ref)
        ? (ref as Record<string, unknown>)
        : null,
    feedback: oneOf(getString(row, "feedback"), FEEDBACK),
  };
});

export async function loadEarliestActivityDate(): Promise<string | null> {
  const db = await createClient();
  const { data, error } = await db
    .from("daily_activity")
    .select("local_date")
    .order("local_date", { ascending: true })
    .limit(1);
  throwIfError(error, "your learning activity");
  const row = rowsOf(data)[0];
  return row ? getString(row, "local_date") : null;
}

/** One month from the precomputed aggregates; switching months never reprocesses history (ANL-H6). */
export async function loadMonthActivity(y: number, m: number): Promise<ActivityDay[]> {
  const db = await createClient();
  const { first, last } = monthBounds(y, m);
  const { data, error } = await db
    .from("daily_activity")
    .select("local_date,points,level,breakdown")
    .gte("local_date", first)
    .lte("local_date", last)
    .order("local_date", { ascending: true });
  throwIfError(error, "your learning activity");
  return rowsOf(data)
    .map(parseDay)
    .filter((day): day is ActivityDay => day !== null);
}
