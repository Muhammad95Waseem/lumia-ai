import { describe, expect, it } from "vitest";
import { moveOptionIndex, optionIndexForKey } from "@/lib/practice/keyboard";

describe("quiz keyboard (QZ-6)", () => {
  it("letters and numbers select an option", () => {
    expect(["a", "B", "c", "D"].map((k) => optionIndexForKey(k, 4))).toEqual([0, 1, 2, 3]);
    expect(["1", "2", "3", "4"].map((k) => optionIndexForKey(k, 4))).toEqual([0, 1, 2, 3]);
  });

  it("ignores keys that are not options, or options that do not exist", () => {
    expect(optionIndexForKey("e", 4)).toBeNull();
    expect(optionIndexForKey("5", 4)).toBeNull();
    expect(optionIndexForKey("0", 4)).toBeNull();
    expect(optionIndexForKey("d", 3)).toBeNull();
    expect(optionIndexForKey("Enter", 4)).toBeNull();
    expect(optionIndexForKey("ab", 4)).toBeNull();
  });

  it("arrow keys move between options and wrap", () => {
    expect(moveOptionIndex(0, "ArrowDown", 4)).toBe(1);
    expect(moveOptionIndex(3, "ArrowDown", 4)).toBe(0);
    expect(moveOptionIndex(0, "ArrowUp", 4)).toBe(3);
    expect(moveOptionIndex(1, "ArrowRight", 4)).toBe(2);
    expect(moveOptionIndex(1, "ArrowLeft", 4)).toBe(0);
    expect(moveOptionIndex(1, "x", 4)).toBeNull();
    expect(moveOptionIndex(0, "ArrowDown", 0)).toBeNull();
  });
});
