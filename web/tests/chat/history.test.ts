import { describe, expect, it } from "vitest";
import {
  HISTORY_PAGE_SIZE,
  decodeCursor,
  encodeCursor,
  fetchHistoryPage,
  groupByRecency,
  groupOf,
  likePattern,
  searchHistory,
} from "@/lib/chat/history";
import type { SessionRow } from "@/lib/chat/types";
import { callsOf, fakeClient } from "./helpers";

const ID = "11111111-1111-4111-8111-111111111111";
const session = (n: number, updatedAt: string): SessionRow => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  title: `Chat ${n}`,
  createdAt: updatedAt,
  updatedAt,
});
const asRows = (rows: SessionRow[]) =>
  rows.map((r) => ({ id: r.id, title: r.title, created_at: r.createdAt, updated_at: r.updatedAt }));

describe("history groups (CHAT-20)", () => {
  const now = "2026-11-28T12:00:00Z";

  it("groups into Today, Yesterday, Previous 7 days and Older, newest first, without empty groups", () => {
    const rows = [
      session(1, "2026-11-28T10:00:00Z"),
      session(2, "2026-11-27T10:00:00Z"),
      session(3, "2026-11-22T10:00:00Z"),
      session(4, "2026-10-01T10:00:00Z"),
    ];
    const groups = groupByRecency(rows, now, "UTC");
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Previous 7 days", "Older"]);
    expect(groupByRecency([rows[0]!], now, "UTC").map((g) => g.id)).toEqual(["today"]);
  });

  it("uses the user's local day, not UTC", () => {
    // 21:30 UTC on the 27th is already the 28th in Karachi (UTC+5).
    expect(groupOf("2026-11-27T21:30:00Z", now, "Asia/Karachi")).toBe("today");
    expect(groupOf("2026-11-27T21:30:00Z", now, "UTC")).toBe("yesterday");
  });

  it("puts day 7 in 'Previous 7 days' and day 8 in 'Older'", () => {
    expect(groupOf("2026-11-21T12:00:00Z", now, "UTC")).toBe("previous7");
    expect(groupOf("2026-11-20T12:00:00Z", now, "UTC")).toBe("older");
  });
});

describe("keyset cursor", () => {
  it("round-trips", () => {
    const c = { updatedAt: "2026-11-09T14:05:00.123456+00:00", id: ID };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
  });

  it("rejects anything that could change the filter it is put into", () => {
    const bad = (u: string, i: string) => decodeCursor(btoa(JSON.stringify({ u, i })));
    expect(bad('x"),or(id.eq.1', ID)).toBeNull();
    expect(bad("2026-11-09T14:05:00Z", "1),or(id.neq.0")).toBeNull();
    expect(bad("not a date", ID)).toBeNull();
    expect(decodeCursor("%%%")).toBeNull();
    expect(decodeCursor(btoa("[]"))).toBeNull();
  });
});

describe("history queries", () => {
  it("loads 30 per page and returns a cursor only when there is more", async () => {
    const rows = Array.from({ length: HISTORY_PAGE_SIZE + 1 }, (_, i) =>
      session(i + 1, `2026-11-${String(28 - Math.floor(i / 2)).padStart(2, "0")}T10:00:00Z`),
    );
    const full = fakeClient(() => ({ data: asRows(rows), error: null }));
    const page = await fetchHistoryPage(full.client, null);
    expect(page.items).toHaveLength(HISTORY_PAGE_SIZE);
    expect(page.nextCursor).not.toBeNull();
    expect(callsOf(full.queries[0]!, "limit")).toEqual([[HISTORY_PAGE_SIZE + 1]]);
    expect(callsOf(full.queries[0]!, "or")).toEqual([]);

    const last = fakeClient(() => ({ data: asRows(rows.slice(0, 5)), error: null }));
    expect((await fetchHistoryPage(last.client, null)).nextCursor).toBeNull();
  });

  it("asks for the explicit columns, newest first with the id as tie-break", async () => {
    const { client, queries } = fakeClient(() => ({ data: [], error: null }));
    await fetchHistoryPage(client, null);
    expect(callsOf(queries[0]!, "select")).toEqual([["id,title,created_at,updated_at"]]);
    expect(callsOf(queries[0]!, "order")).toEqual([
      ["updated_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
  });

  it("continues after the cursor", async () => {
    const { client, queries } = fakeClient(() => ({ data: [], error: null }));
    const cursor = encodeCursor({ updatedAt: "2026-11-09T14:05:00Z", id: ID });
    await fetchHistoryPage(client, cursor);
    const [filter] = callsOf(queries[0]!, "or")[0] ?? [];
    expect(filter).toBe(
      `updated_at.lt."2026-11-09T14:05:00Z",and(updated_at.eq."2026-11-09T14:05:00Z",id.lt.${ID})`,
    );
  });

  it("ignores a tampered cursor instead of putting it into a filter", async () => {
    const { client, queries } = fakeClient(() => ({ data: [], error: null }));
    await fetchHistoryPage(client, btoa(JSON.stringify({ u: "x),or(1", i: "y" })));
    expect(callsOf(queries[0]!, "or")).toEqual([]);
  });

  it("turns a database error into an error the screen can show", async () => {
    const { client } = fakeClient(() => ({ data: null, error: { message: "boom" } }));
    await expect(fetchHistoryPage(client, null)).rejects.toThrow("history_load_failed");
  });

  it("escapes LIKE wildcards in the search text", () => {
    expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
    expect(likePattern("  hi  ")).toBe("%hi%");
  });

  it("finds chats by title and by message text, once each, newest first", async () => {
    const a = session(1, "2026-11-01T10:00:00Z");
    const b = session(2, "2026-11-03T10:00:00Z");
    const { client, queries } = fakeClient((rec) => {
      if (rec.table === "chat_messages")
        return {
          data: [{ session_id: a.id }, { session_id: b.id }, { session_id: b.id }],
          error: null,
        };
      return callsOf(rec, "in").length > 0
        ? { data: asRows([b]), error: null }
        : { data: asRows([a]), error: null };
    });
    const found = await searchHistory(client, "joins");
    expect(found.map((r) => r.id)).toEqual([b.id, a.id]);
    expect(callsOf(queries[0]!, "ilike")[0]).toEqual(["title", "%joins%"]);
    expect(callsOf(queries[2]!, "in")[0]).toEqual(["id", [b.id]]);
    expect(await searchHistory(client, "   ")).toEqual([]);
  });
});
