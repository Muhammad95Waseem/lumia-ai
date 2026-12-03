import { describe, expect, it } from "vitest";
import type { components } from "@/lib/api-types";
import { quotaView } from "@/lib/chat/quota";

type Limits = components["schemas"]["LimitsResponse"];
const win = (remaining: number, limit: number) => ({
  limit,
  used: limit - remaining,
  remaining,
  resets_at: "2026-11-30T00:00:00Z",
});
const limits = (
  activities: Record<
    string,
    { daily: ReturnType<typeof win> | null; weekly: ReturnType<typeof win> | null }
  >,
) => ({ activities }) as unknown as Limits;
const time = () => "09:00";

describe("limit hints (AI-7)", () => {
  it("shows nothing while the allowance is comfortable or unknown", () => {
    expect(quotaView(null, [], time)).toEqual({ blocked: false, text: null });
    expect(
      quotaView(limits({ chat: { daily: win(40, 50), weekly: null } }), [], time).text,
    ).toBeNull();
  });

  it("shows the remaining count within 20% of the limit", () => {
    const v = quotaView(limits({ chat: { daily: win(10, 50), weekly: null } }), [], time);
    expect(v).toEqual({ blocked: false, text: "10 of 50 messages left today." });
  });

  it("blocks at the limit and says when it resets in local time", () => {
    const v = quotaView(limits({ chat: { daily: win(0, 50), weekly: null } }), [], time);
    expect(v.blocked).toBe(true);
    expect(v.text).toBe("Daily limit reached for messages. Resets at 09:00 (your time).");
  });

  it("also looks at the allowance of an active mode and reports the tightest one", () => {
    const l = limits({
      chat: { daily: win(40, 50), weekly: null },
      quiz_gen: { daily: win(0, 10), weekly: null },
    });
    expect(quotaView(l, [], time).blocked).toBe(false);
    const v = quotaView(l, ["quiz"], time);
    expect(v.blocked).toBe(true);
    expect(v.text).toContain("quiz generations");
  });

  it("understands weekly windows", () => {
    const v = quotaView(
      limits({ course_gen: { daily: null, weekly: win(0, 2) } }),
      ["course"],
      time,
    );
    expect(v.text).toBe(
      "Weekly limit reached for course generations. Resets at 09:00 (your time).",
    );
  });
});
