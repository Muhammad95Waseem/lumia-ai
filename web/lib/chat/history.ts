import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { UUID_RE, asList, asString, isRecord } from "./guards";
import { parseSessionRows } from "./rows";
import type { SessionRow } from "./types";

export const HISTORY_PAGE_SIZE = 30;
const COLUMNS = "id,title,created_at,updated_at";

export type HistoryGroupId = "today" | "yesterday" | "previous7" | "older";
export const GROUP_LABELS: Record<HistoryGroupId, string> = {
  today: "Today",
  yesterday: "Yesterday",
  previous7: "Previous 7 days",
  older: "Older",
};

export type HistoryGroup = { id: HistoryGroupId; label: string; rows: SessionRow[] };

// "YYYY-MM-DD" of an instant in the user's time zone.
export function localDay(iso: string, timeZone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function dayDiff(laterDay: string, earlierDay: string): number {
  return Math.round(
    (Date.parse(`${laterDay}T00:00:00Z`) - Date.parse(`${earlierDay}T00:00:00Z`)) / 86_400_000,
  );
}

export function groupOf(updatedAt: string, nowIso: string, timeZone: string): HistoryGroupId {
  const diff = dayDiff(localDay(nowIso, timeZone), localDay(updatedAt, timeZone));
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  if (diff <= 7) return "previous7";
  return "older";
}

// Order is kept (the query already sorts newest first); empty groups are left out (CHAT-20).
export function groupByRecency(
  rows: readonly SessionRow[],
  nowIso: string,
  timeZone: string,
): HistoryGroup[] {
  const groups = new Map<HistoryGroupId, SessionRow[]>();
  for (const row of rows) {
    const id = groupOf(row.updatedAt, nowIso, timeZone);
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  const order: HistoryGroupId[] = ["today", "yesterday", "previous7", "older"];
  return order.flatMap((id) => {
    const list = groups.get(id);
    return list ? [{ id, label: GROUP_LABELS[id], rows: list }] : [];
  });
}

export type Cursor = { updatedAt: string; id: string };

export function encodeCursor(c: Cursor): string {
  return btoa(JSON.stringify({ u: c.updatedAt, i: c.id }));
}

// The cursor goes into a PostgREST filter string, so it is validated strictly before use.
export function decodeCursor(raw: string): Cursor | null {
  try {
    const v: unknown = JSON.parse(atob(raw));
    if (!isRecord(v)) return null;
    const updatedAt = asString(v.u);
    const id = asString(v.i);
    if (!updatedAt || !id || !UUID_RE.test(id) || Number.isNaN(Date.parse(updatedAt))) return null;
    if (!/^[0-9TZ:.+-]+$/.test(updatedAt)) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

export type HistoryPage = { items: SessionRow[]; nextCursor: string | null };

// Keyset pagination on (updated_at, id), 30 per page.
export async function fetchHistoryPage(
  client: SupabaseClient<Database>,
  cursor: string | null,
): Promise<HistoryPage> {
  let query = client
    .from("chat_sessions")
    .select(COLUMNS)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(HISTORY_PAGE_SIZE + 1);
  const c = cursor ? decodeCursor(cursor) : null;
  if (c)
    query = query.or(
      `updated_at.lt."${c.updatedAt}",and(updated_at.eq."${c.updatedAt}",id.lt.${c.id})`,
    );
  const { data, error } = await query;
  if (error) throw new Error("history_load_failed", { cause: error });
  const rows = parseSessionRows(data);
  const items = rows.slice(0, HISTORY_PAGE_SIZE);
  const last = items[items.length - 1];
  const hasMore = rows.length > HISTORY_PAGE_SIZE;
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor({ updatedAt: last.updatedAt, id: last.id }) : null,
  };
}

export function likePattern(text: string): string {
  const escaped = text
    .trim()
    .slice(0, 100)
    .replace(/[\\%_]/g, (ch) => `\\${ch}`);
  return `%${escaped}%`;
}

// Search across titles and message text (CHAT-19). It shows the 30 most recent matches and does not paginate.
export async function searchHistory(
  client: SupabaseClient<Database>,
  text: string,
): Promise<SessionRow[]> {
  if (text.trim() === "") return [];
  const pattern = likePattern(text);
  const [titles, messages] = await Promise.all([
    client
      .from("chat_sessions")
      .select(COLUMNS)
      .ilike("title", pattern)
      .order("updated_at", { ascending: false })
      .limit(HISTORY_PAGE_SIZE),
    client.from("chat_messages").select("session_id").ilike("content", pattern).limit(200),
  ]);
  if (titles.error || messages.error)
    throw new Error("history_search_failed", { cause: titles.error ?? messages.error });
  const byTitle = parseSessionRows(titles.data);
  const known = new Set(byTitle.map((r) => r.id));
  const extraIds: string[] = [];
  const msgRows: unknown = messages.data;
  for (const m of asList(msgRows)) {
    const id = isRecord(m) ? asString(m.session_id) : null;
    if (id && !known.has(id) && !extraIds.includes(id)) extraIds.push(id);
  }
  let byMessage: SessionRow[] = [];
  if (extraIds.length > 0) {
    const found = await client
      .from("chat_sessions")
      .select(COLUMNS)
      .in("id", extraIds.slice(0, HISTORY_PAGE_SIZE));
    if (found.error) throw new Error("history_search_failed", { cause: found.error });
    byMessage = parseSessionRows(found.data);
  }
  return [...byTitle, ...byMessage]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, HISTORY_PAGE_SIZE);
}
