import { asList, asNumber, asString, isRecord, isSafePath } from "./guards";
import { parseMode, parseModes } from "./modes";
import type { Mode, ResourceCard } from "./types";

// One failed mode of a generation. The wire type of `errors` is an open object, so every key is read defensively.
export type ModeError = { mode: Mode | null; code: string; message: string };

export type DonePayload = {
  messageId: string | null;
  cards: ResourceCard[];
  errors: ModeError[];
  clarify: { modes: Mode[] } | null;
  offer: { modes: Mode[]; topic: string } | null;
  remaining: Record<string, number>;
};

export function parseCard(v: unknown): ResourceCard | null {
  if (!isRecord(v)) return null;
  const id = asString(v.id);
  const title = asString(v.title);
  const href = asString(v.href);
  const kind = v.kind;
  const state = v.state;
  const refId = v.ref_id === null ? null : asString(v.ref_id);
  if (!id || title === null || !href || !isSafePath(href) || !isRecord(v.summary)) return null;
  if (kind !== "quiz" && kind !== "task" && kind !== "course") return null;
  if (state !== "available" && state !== "expired" && state !== "replaced") return null;
  return { id, kind, ref_id: refId, title, summary: v.summary, state, href };
}

export function parseModeError(v: unknown): ModeError | null {
  if (!isRecord(v)) return null;
  const code = asString(v.code) ?? "internal_error";
  const message = asString(v.message) ?? "";
  return { mode: parseMode(v.mode), code, message };
}

function parseRemaining(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(v)) return out;
  for (const [key, value] of Object.entries(v)) {
    const n = asNumber(value);
    if (n !== null) out[key] = n;
  }
  return out;
}

// The `done` event: { message_id, resources, usage: { remaining, errors, clarify, offer } } (SD3).
export function parseDone(data: Record<string, unknown>): DonePayload {
  const usage = isRecord(data.usage) ? data.usage : {};
  const cards: ResourceCard[] = [];
  for (const item of asList(data.resources)) {
    const card = parseCard(item);
    if (card) cards.push(card);
  }
  const errors: ModeError[] = [];
  for (const item of asList(usage.errors)) {
    const e = parseModeError(item);
    if (e) errors.push(e);
  }
  const clarifyModes = isRecord(usage.clarify) ? parseModes(usage.clarify.modes) : [];
  const offerTopic = isRecord(usage.offer) ? asString(usage.offer.topic) : null;
  const offerModes = isRecord(usage.offer) ? parseModes(usage.offer.modes) : [];
  return {
    messageId: asString(data.message_id),
    cards,
    errors,
    clarify: isRecord(usage.clarify) && clarifyModes.length > 0 ? { modes: clarifyModes } : null,
    offer: offerTopic && offerModes.length > 0 ? { modes: offerModes, topic: offerTopic } : null,
    remaining: parseRemaining(usage.remaining),
  };
}
