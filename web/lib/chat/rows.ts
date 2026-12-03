import { asList, asNumber, asString, isRecord, isSafePath } from "./guards";
import { parseModes } from "./modes";
import type { MessageRow, ResourceCard, ResourceRow, SessionRow } from "./types";

export function parseMessageRows(data: unknown): MessageRow[] {
  const out: MessageRow[] = [];
  for (const v of asList(data)) {
    if (!isRecord(v)) continue;
    const id = asString(v.id);
    const seq = asNumber(v.seq);
    const content = asString(v.content);
    const clientMessageId = asString(v.client_message_id);
    const createdAt = asString(v.created_at);
    const role = v.role;
    const status = v.status;
    if (!id || seq === null || content === null || !clientMessageId || !createdAt) continue;
    if (role !== "user" && role !== "assistant") continue;
    if (status !== "complete" && status !== "stopped" && status !== "failed") continue;
    out.push({
      id,
      seq,
      role,
      content,
      modes: parseModes(v.modes),
      status,
      clientMessageId,
      createdAt,
    });
  }
  return out;
}

export function parseSessionRows(data: unknown): SessionRow[] {
  const out: SessionRow[] = [];
  for (const v of asList(data)) {
    if (!isRecord(v)) continue;
    const id = asString(v.id);
    const title = asString(v.title);
    const createdAt = asString(v.created_at);
    const updatedAt = asString(v.updated_at);
    if (!id || title === null || !createdAt || !updatedAt) continue;
    out.push({ id, title, createdAt, updatedAt });
  }
  return out;
}

export function parseResourceRows(data: unknown): ResourceRow[] {
  const out: ResourceRow[] = [];
  for (const v of asList(data)) {
    if (!isRecord(v)) continue;
    const id = asString(v.id);
    const createdAt = asString(v.created_at);
    const kind = v.kind;
    const state = v.state;
    if (!id || !createdAt || !isRecord(v.summary)) continue;
    if (kind !== "task" && kind !== "quiz" && kind !== "course") continue;
    if (state !== "available" && state !== "expired" && state !== "replaced") continue;
    out.push({
      id,
      kind,
      refId: v.ref_id === null ? null : asString(v.ref_id),
      summary: v.summary,
      state,
      createdAt,
    });
  }
  return out;
}

const DEFAULT_TITLES = { task: "Coding task", quiz: "Quiz", course: "Course" } as const;

// chat_resources keeps references and summary metadata only (BR-1); title and link are derived here.
export function cardFromRow(row: ResourceRow): ResourceCard {
  const title = asString(row.summary.title) ?? DEFAULT_TITLES[row.kind];
  let href: string = row.kind === "task" ? "/sandbox" : "/quiz";
  if (row.kind === "course") href = row.refId ? `/courses/${row.refId}` : "/courses";
  return {
    id: row.id,
    kind: row.kind,
    ref_id: row.refId,
    title,
    summary: row.summary,
    state: row.state,
    href,
  };
}

export function messageIdOfCard(card: ResourceCard): string | null {
  return asString(card.summary.message_id);
}

export function isCardHrefSafe(card: ResourceCard): boolean {
  return isSafePath(card.href);
}
