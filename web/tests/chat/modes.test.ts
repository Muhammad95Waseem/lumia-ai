import { describe, expect, it } from "vitest";
import {
  chipLabel,
  isModeDisabled,
  normalizeModes,
  offerLabel,
  parseModes,
  summaryLine,
  toggleMode,
} from "@/lib/chat/modes";
import type { Mode } from "@/lib/chat/types";

describe("mode toggle rules (CHAT-10, CHAT-11)", () => {
  it("starts all off and toggles Code and Quiz independently", () => {
    expect(toggleMode([], "code")).toEqual(["code"]);
    expect(toggleMode(["code"], "quiz")).toEqual(["quiz", "code"]);
    expect(toggleMode(["quiz", "code"], "code")).toEqual(["quiz"]);
    expect(toggleMode(["quiz"], "quiz")).toEqual([]);
  });

  it("makes Course exclusive: it disables Code and Quiz, and they disable it", () => {
    expect(isModeDisabled("course", ["code"])).toBe(true);
    expect(isModeDisabled("course", ["quiz"])).toBe(true);
    expect(isModeDisabled("course", ["quiz", "code"])).toBe(true);
    expect(isModeDisabled("course", [])).toBe(false);
    expect(isModeDisabled("code", ["course"])).toBe(true);
    expect(isModeDisabled("quiz", ["course"])).toBe(true);
    expect(isModeDisabled("code", ["quiz"])).toBe(false);
  });

  it("ignores a click on a disabled toggle", () => {
    expect(toggleMode(["code"], "course")).toEqual(["code"]);
    expect(toggleMode(["course"], "quiz")).toEqual(["course"]);
    expect(toggleMode(["course"], "code")).toEqual(["course"]);
  });

  it("turning Course off re-enables the others", () => {
    const off = toggleMode(["course"], "course");
    expect(off).toEqual([]);
    expect(isModeDisabled("code", off)).toBe(false);
  });

  it("never reaches a state with Course next to another mode, whatever the click order", () => {
    const all: Mode[] = ["course", "quiz", "code"];
    const walk = (state: Mode[], depth: number) => {
      expect(state.includes("course") && state.length > 1).toBe(false);
      if (depth === 0) return;
      for (const m of all) walk(toggleMode(state, m), depth - 1);
    };
    walk([], 5);
  });

  it("normalises modes that come from outside (URL, offer)", () => {
    expect(normalizeModes(["code", "course"])).toEqual(["course"]);
    expect(normalizeModes(["code", "quiz"])).toEqual(["quiz", "code"]);
    expect(normalizeModes([])).toEqual([]);
  });
});

describe("mode labels", () => {
  it("writes the 'Will generate' line in the order of the wireframe", () => {
    expect(summaryLine(["code"])).toBe("Will generate: coding task");
    expect(summaryLine(["quiz"])).toBe("Will generate: quiz");
    expect(summaryLine(["course"])).toBe("Will generate: course");
    expect(summaryLine(["quiz", "code"])).toBe("Will generate: coding task + quiz");
    expect(summaryLine([])).toBeNull();
  });

  it("labels the header chip and the offer button", () => {
    expect(chipLabel(["quiz", "code"])).toBe("Code + Quiz");
    expect(chipLabel([])).toBeNull();
    expect(offerLabel(["quiz"])).toBe("Generate this quiz?");
    expect(offerLabel(["code", "quiz"])).toBe("Generate this coding task and quiz?");
  });

  it("parses modes defensively", () => {
    expect(parseModes(["quiz", "nonsense", "quiz", 3, "code"])).toEqual(["quiz", "code"]);
    expect(parseModes("quiz")).toEqual([]);
    expect(parseModes(null)).toEqual([]);
  });
});
