import { describe, expect, it } from "vitest";
import {
  caseStatus,
  hiddenFailures,
  resultSummary,
  trimMessage,
  verdictLabel,
  visibleCaseStatuses,
  visibleCounts,
} from "@/lib/practice/verdicts";
import { caseResult } from "./helpers";

describe("test results (SBX-4, SBX-9)", () => {
  const tests = [
    caseResult(0, "passed"),
    caseResult(1, "wrong_answer"),
    caseResult(0, "timeout", false, { message: "empty input" }),
    caseResult(1, "passed", false),
  ];

  it("has its own wording for every kind of failure", () => {
    expect(verdictLabel("passed")).toBe("Passed");
    expect(verdictLabel("wrong_answer")).toBe("Wrong answer");
    expect(verdictLabel("compilation_error")).toBe("Compilation error");
    expect(verdictLabel("runtime_error")).toBe("Runtime error");
    expect(verdictLabel("timeout")).toBe("Time limit exceeded");
    expect(verdictLabel("memory_limit")).toBe("Memory limit exceeded");
    expect(verdictLabel("output_limit")).toBe("Output limit exceeded");
    expect(verdictLabel("environment_error")).toBe("Environment error");
  });

  it("gives the three visible cases a status; a case not run yet is 'notrun'", () => {
    expect(visibleCaseStatuses(tests, 3)).toEqual(["passed", "failed", "notrun"]);
    expect(visibleCaseStatuses(null, 3)).toEqual(["notrun", "notrun", "notrun"]);
    expect(caseStatus(undefined)).toBe("notrun");
  });

  it("counts only the visible tests: '2 of 3 visible tests passed'", () => {
    const visible = [
      caseResult(0, "passed"),
      caseResult(1, "passed"),
      caseResult(2, "wrong_answer"),
    ];
    expect(visibleCounts([...visible, caseResult(0, "timeout", false)])).toEqual({
      passed: 2,
      total: 3,
    });
    expect(resultSummary({ tests: visible, compile_error: null }, false)).toBe(
      "2 of 3 visible tests passed",
    );
    expect(resultSummary({ tests: visible, compile_error: null }, true)).toBe(
      "2 of 3 visible tests passed · also checked against hidden edge-case tests",
    );
  });

  it("says no tests ran when the code did not compile", () => {
    expect(resultSummary({ tests: [], compile_error: "error: expected ;" }, true)).toBe(
      "The code did not compile, so no tests ran.",
    );
  });

  it("lists failed hidden tests by category and never reveals their data", () => {
    const failures = hiddenFailures(tests);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      verdict: "timeout",
      message: "empty input",
      input: null,
      expected: null,
      actual: null,
    });
  });

  it("trims and caps compiler and runtime messages", () => {
    expect(trimMessage(null)).toBeNull();
    expect(trimMessage("   \n")).toBeNull();
    expect(trimMessage("  boom  ")).toBe("boom");
    const long = trimMessage("x".repeat(5000)) ?? "";
    expect(long.length).toBeLessThan(2100);
    expect(long.endsWith("…")).toBe(true);
  });
});
