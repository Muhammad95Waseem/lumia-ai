import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { asString, isRecord } from "./guards";
import { parseMessageRows, parseResourceRows } from "./rows";
import type { MessageRow, ResourceRow } from "./types";

export const MESSAGE_PAGE_SIZE = 50;
const MESSAGE_COLUMNS = "id,seq,role,content,modes,status,client_message_id,created_at";

export type MessagePage = { rows: MessageRow[]; hasMore: boolean };

// Newest first in pages of 50 ("Load earlier messages", CHAT-20). Order is by the server `seq`, never by time (CHAT-21).
// Rows come back in ascending seq so the caller can render them directly.
export async function fetchMessagesPage(
  client: SupabaseClient<Database>,
  sessionId: string,
  beforeSeq: number | null,
): Promise<MessagePage> {
  let query = client
    .from("chat_messages")
    .select(MESSAGE_COLUMNS)
    .eq("session_id", sessionId)
    .order("seq", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE + 1);
  if (beforeSeq !== null) query = query.lt("seq", beforeSeq);
  const { data, error } = await query;
  if (error) throw new Error("messages_load_failed", { cause: error });
  const rows = parseMessageRows(data);
  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  return { rows: rows.slice(0, MESSAGE_PAGE_SIZE).sort((a, b) => a.seq - b.seq), hasMore };
}

export async function fetchResources(
  client: SupabaseClient<Database>,
  sessionId: string,
): Promise<ResourceRow[]> {
  const { data, error } = await client
    .from("chat_resources")
    .select("id,kind,ref_id,summary,state,created_at")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true });
  if (error) throw new Error("resources_load_failed", { cause: error });
  return parseResourceRows(data);
}

export async function fetchSessionTitle(
  client: SupabaseClient<Database>,
  sessionId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("chat_sessions")
    .select("title")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new Error("session_load_failed", { cause: error });
  const row: unknown = data;
  return isRecord(row) ? asString(row.title) : null;
}

// A generation that was still running when the page loaded (refresh during generation, CHAT-22).
export async function fetchRunningGeneration(
  client: SupabaseClient<Database>,
  sessionId: string,
): Promise<{ userMessageId: string } | null> {
  const { data, error } = await client
    .from("chat_generations")
    .select("user_message_id,status")
    .eq("session_id", sessionId)
    .eq("status", "running")
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("generation_load_failed", { cause: error });
  const first: unknown = Array.isArray(data) ? data[0] : null;
  const id = isRecord(first) ? asString(first.user_message_id) : null;
  return id ? { userMessageId: id } : null;
}
