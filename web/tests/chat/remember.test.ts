import { describe, expect, it } from "vitest";
import { describeProfile } from "@/lib/chat/remember";

describe("What Lumia remembers (CHAT-29)", () => {
  it("shows only the sections that have content, in plain language", () => {
    const view = describeProfile({
      style_prefs: { depth: "short", examples: true },
      subject_levels: { python: "intermediate" },
      goals: ["learn SQL", "pass the exam"],
      struggle_topics: [],
      updated_at: "2026-11-01T00:00:00Z",
    });
    expect(view.sections.map((s) => s.title)).toEqual([
      "Style and depth",
      "Levels per subject",
      "Goals",
    ]);
    expect(view.sections[0]?.lines).toEqual(["Depth: short", "Examples: true"]);
    expect(view.sections[1]?.lines).toEqual(["Python: intermediate"]);
    expect(view.sections[2]?.lines).toEqual(["learn SQL", "pass the exam"]);
    expect(view.updatedAt).toBe("2026-11-01T00:00:00Z");
  });

  it("turns snake_case keys into readable labels", () => {
    expect(
      describeProfile({ style_prefs: { preferred_language: "python" } }).sections[0]?.lines,
    ).toEqual(["Preferred language: python"]);
  });

  it("is empty for a new user or an unreadable row (cold start)", () => {
    expect(describeProfile(null)).toEqual({ updatedAt: null, sections: [] });
    expect(describeProfile({})).toEqual({ updatedAt: null, sections: [] });
    expect(
      describeProfile({ goals: [{ nested: "object" }, 7], style_prefs: "text" }).sections,
    ).toEqual([{ title: "Goals", lines: ["7"] }]);
  });
});
