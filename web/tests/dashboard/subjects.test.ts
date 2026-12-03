import { describe, expect, it } from "vitest";
import {
  levelLabel,
  normalizeName,
  sortSubjects,
  subjectProgress,
  validateSubjectForm,
  validateTopicName,
  withTrailingEmpty,
} from "@/lib/dashboard/subjects";
import { fieldErrorsFrom, suggestTitle, validateReminder } from "@/lib/dashboard/validation";
import type { Subject } from "@/lib/dashboard/types";

describe("subject progress (DSH-S6)", () => {
  it("is understood divided by total, and 0 without topics", () => {
    const topics = (statuses: Array<"not_started" | "learning" | "understood">) =>
      statuses.map((status) => ({ status }));
    expect(
      subjectProgress(
        topics(["understood", "learning", "not_started", "understood", "understood"]),
      ),
    ).toBe(60);
    expect(subjectProgress([])).toBe(0);
    expect(subjectProgress(topics(["understood"]))).toBe(100);
    expect(subjectProgress(topics(["understood", "learning", "learning"]))).toBe(33);
  });
});

describe("topic rows (DSH-S3)", () => {
  it("keeps exactly one empty row at the end", () => {
    expect(withTrailingEmpty([])).toEqual([""]);
    expect(withTrailingEmpty(["a"])).toEqual(["a", ""]);
    expect(withTrailingEmpty(["a", ""])).toEqual(["a", ""]);
    expect(withTrailingEmpty(["a", "", ""])).toEqual(["a", ""]);
    expect(withTrailingEmpty(["", "b"])).toEqual(["", "b", ""]);
  });
});

describe("subject form validation (DSH-S3, DAT-4)", () => {
  const base = {
    name: "Compiler Construction",
    topics: ["What is a compiler", ""],
    existingNames: ["Python Fundamentals"],
    subjectCount: 3,
  };
  it("accepts a valid form and a subject without topics", () => {
    expect(validateSubjectForm(base).valid).toBe(true);
    expect(validateSubjectForm({ ...base, topics: [""] }).valid).toBe(true);
  });
  it("requires a name", () => {
    const result = validateSubjectForm({ ...base, name: "   " });
    expect(result.name).not.toBeNull();
    expect(result.valid).toBe(false);
  });
  it("rejects a duplicate name, ignoring case and extra spaces", () => {
    expect(validateSubjectForm({ ...base, name: "  python   FUNDAMENTALS " }).name).toBe(
      "You already have a subject with this name.",
    );
  });
  it("flags the second copy of a duplicate topic, ignoring case", () => {
    const result = validateSubjectForm({ ...base, topics: ["Parsing", "parsing ", "Lexing", ""] });
    expect(result.topics).toEqual({ 1: "This topic is already in the list." });
    expect(result.valid).toBe(false);
  });
  it("enforces the subject and topic limits", () => {
    expect(validateSubjectForm({ ...base, subjectCount: 20 }).form).not.toBeNull();
    const many = Array.from({ length: 31 }, (_, index) => `Topic ${index}`);
    expect(validateSubjectForm({ ...base, topics: many }).form).not.toBeNull();
  });
  it("checks a single topic name against the others", () => {
    const topics = [
      { id: "1", name: "Parsing" },
      { id: "2", name: "Lexing" },
    ];
    expect(validateTopicName("parsing", topics)).not.toBeNull();
    expect(validateTopicName("parsing", topics, "1")).toBeNull();
    expect(validateTopicName(" ", topics)).not.toBeNull();
    expect(validateTopicName("Grammar", topics)).toBeNull();
  });
  it("normalises names", () => {
    expect(normalizeName("  A   b ")).toBe("a b");
  });
});

describe("ordering and labels", () => {
  const s = (id: string, updatedAt: string, createdAt: string): Subject => ({
    id,
    name: id,
    updatedAt,
    createdAt,
    topics: [],
  });
  it("orders subjects by latest update, then creation", () => {
    const sorted = sortSubjects([
      s("a", "2026-10-01", "2026-09-01"),
      s("b", "2026-10-05", "2026-09-02"),
      s("c", "2026-10-05", "2026-09-03"),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["c", "b", "a"]);
  });
  it("words an evidence level", () => {
    expect(levelLabel("demonstrated")).toBe("Demonstrated");
    expect(levelLabel("practice_level")).toBe("Practice level");
    expect(levelLabel(null)).toBe("Evidence");
  });
});

describe("reminder form validation (DSH-M1, W-19)", () => {
  const valid = {
    type: "quiz" as const,
    assigned: "27/10/2026",
    deadline: "28/10/2026",
    subject: "other",
    title: "DBMS quiz",
  };
  it("accepts a valid form", () => {
    expect(validateReminder(valid).valid).toBe(true);
  });
  it("uses the wireframe message when the deadline is earlier than the assigned date", () => {
    const result = validateReminder({ ...valid, assigned: "28/10/2026", deadline: "27/10/2026" });
    expect(result.deadline).toBe("Deadline cannot be earlier than the assigned date.");
    expect(result.valid).toBe(false);
  });
  it("allows equal dates, as in the defaults of DSH-M5", () => {
    expect(
      validateReminder({ ...valid, assigned: "27/10/2026", deadline: "27/10/2026" }).valid,
    ).toBe(true);
  });
  it("requires real dates, a subject choice and a title", () => {
    const result = validateReminder({
      ...valid,
      assigned: "31/02/2026",
      deadline: "",
      subject: "",
      title: "  ",
    });
    expect(result.assigned).not.toBeNull();
    expect(result.deadline).not.toBeNull();
    expect(result.subject).not.toBeNull();
    expect(result.title).not.toBeNull();
  });
  it("reads the 422 field messages of the server", () => {
    expect(
      fieldErrorsFrom({ fields: [{ field: "deadline", message: "Too early" }, { nope: 1 }] }),
    ).toEqual({ deadline: "Too early" });
    expect(fieldErrorsFrom({})).toEqual({});
  });
  it("suggests a title from subject and type", () => {
    expect(suggestTitle("quiz", "Database Systems")).toBe("Database Systems Quiz");
    expect(suggestTitle("exam", null)).toBe("");
  });
});
