import { describe, expect, it } from "vitest";
import { activeReducer, isExpired, type ActiveState } from "@/lib/practice/active";

type Thing = { id: string; n?: number };
const ready = (id: string): ActiveState<Thing> => ({
  status: "ready",
  data: { id },
  replaced: false,
  latest: { id },
});
const load = (s: ActiveState<Thing>, ev: Parameters<typeof activeReducer<Thing>>[1]) =>
  activeReducer<Thing>(s, ev);

describe("active task or quiz in one tab (EPH-5)", () => {
  it("loads, or shows the empty state when there is none (SBX-14)", () => {
    expect(load({ status: "loading" }, { type: "loaded", data: { id: "a" } })).toEqual(ready("a"));
    expect(load({ status: "loading" }, { type: "loaded", data: null })).toEqual({
      status: "empty",
    });
  });

  it("keeps an error until a load works", () => {
    const error = load({ status: "loading" }, { type: "failed", error: new Error("x") });
    expect(error.status).toBe("error");
    expect(load(error, { type: "loaded", data: { id: "a" } }).status).toBe("ready");
  });

  it("a failed background check never breaks a screen that is showing", () => {
    const s = ready("a");
    expect(load(s, { type: "failed", error: new Error("x") })).toBe(s);
  });

  it("the same session on focus changes nothing", () => {
    const s = ready("a");
    expect(load(s, { type: "refreshed", data: { id: "a", n: 2 } })).toBe(s);
  });

  it("another session on focus marks this one replaced and keeps what is on screen", () => {
    const s = load(ready("a"), { type: "refreshed", data: { id: "b" } });
    expect(s).toMatchObject({
      status: "ready",
      replaced: true,
      data: { id: "a" },
      latest: { id: "b" },
    });
  });

  it("no session on focus means it is gone", () => {
    const s = load(ready("a"), { type: "refreshed", data: null });
    expect(s).toMatchObject({ replaced: true, latest: null });
  });

  it("'load current' swaps to the new session, or to the empty state", () => {
    const replaced = load(ready("a"), { type: "refreshed", data: { id: "b" } });
    expect(load(replaced, { type: "accept" })).toEqual(ready("b"));
    const gone = load(ready("a"), { type: "refreshed", data: null });
    expect(load(gone, { type: "accept" })).toEqual({ status: "empty" });
  });

  it("a session that came back is not replaced any more", () => {
    const replaced = load(ready("a"), { type: "refreshed", data: { id: "b" } });
    expect(load(replaced, { type: "refreshed", data: { id: "a" } })).toMatchObject({
      replaced: false,
    });
  });

  it("an empty screen picks up a session created in another tab", () => {
    expect(load({ status: "empty" }, { type: "refreshed", data: { id: "x" } })).toEqual(ready("x"));
    expect(load({ status: "empty" }, { type: "refreshed", data: null })).toEqual({
      status: "empty",
    });
  });

  it("expiry (SBX-15)", () => {
    expect(isExpired(null, Date.now())).toBe(false);
    expect(isExpired("2026-11-28T10:00:00Z", Date.parse("2026-11-28T10:00:01Z"))).toBe(true);
    expect(isExpired("2026-11-28T10:00:00Z", Date.parse("2026-11-28T09:59:59Z"))).toBe(false);
    expect(isExpired("garbage", Date.now())).toBe(false);
  });
});
