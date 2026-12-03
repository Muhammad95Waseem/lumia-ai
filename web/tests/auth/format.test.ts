// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatLocal } from "@/lib/format";

afterEach(() => {
  vi.useRealTimers();
});

describe("formatLocal", () => {
  const iso = "2026-11-17T20:30:00Z";

  it("formats date, time and datetime in the given zone (DD/MM/YYYY, 24 hour)", () => {
    expect(formatLocal(iso, "Asia/Karachi", "date")).toBe("18/11/2026");
    expect(formatLocal(iso, "Asia/Karachi", "time")).toBe("01:30");
    expect(formatLocal(iso, "Asia/Karachi", "datetime")).toBe("18/11/2026 01:30");
    expect(formatLocal(iso, "UTC", "datetime")).toBe("17/11/2026 20:30");
  });

  it("never uses AM or PM", () => {
    expect(formatLocal("2026-11-17T15:05:00Z", "UTC", "time")).toBe("15:05");
    expect(formatLocal("2026-11-17T00:05:00Z", "UTC", "time")).toBe("00:05");
  });

  it("returns an empty string for an invalid date", () => {
    expect(formatLocal("not a date", "UTC", "date")).toBe("");
  });

  it("falls back to UTC for an invalid zone", () => {
    expect(formatLocal(iso, "Mars/Olympus", "datetime")).toBe("17/11/2026 20:30");
  });

  it("handles daylight saving transitions", () => {
    expect(formatLocal("2026-07-01T12:00:00Z", "America/New_York", "time")).toBe("08:00");
    expect(formatLocal("2026-12-01T12:00:00Z", "America/New_York", "time")).toBe("07:00");
  });

  describe("relative", () => {
    it("names today, tomorrow and yesterday, then weekdays, then the date", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-17T10:00:00Z")); // a Tuesday
      expect(formatLocal("2026-11-17T23:00:00Z", "UTC", "relative")).toBe("Today");
      expect(formatLocal("2026-11-18T01:00:00Z", "UTC", "relative")).toBe("Tomorrow");
      expect(formatLocal("2026-11-16T12:00:00Z", "UTC", "relative")).toBe("Yesterday");
      expect(formatLocal("2026-11-20T12:00:00Z", "UTC", "relative")).toBe("Friday");
      expect(formatLocal("2026-11-23T12:00:00Z", "UTC", "relative")).toBe("Monday");
      expect(formatLocal("2026-11-24T12:00:00Z", "UTC", "relative")).toBe("24/11/2026");
      expect(formatLocal("2026-11-01T12:00:00Z", "UTC", "relative")).toBe("01/11/2026");
    });

    it("compares calendar days in the person's zone, not in UTC", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-17T20:00:00Z")); // 01:00 on the 18th in Karachi
      expect(formatLocal("2026-11-18T05:00:00Z", "Asia/Karachi", "relative")).toBe("Today");
      expect(formatLocal("2026-11-18T05:00:00Z", "UTC", "relative")).toBe("Tomorrow");
    });
  });
});
