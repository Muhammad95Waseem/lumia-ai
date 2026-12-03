// Tests of the self-test logic. The "real harness" tests run sandbox/harness.py on this machine through LocalBox.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { LocalBox } from "./local_box.ts";
import { buildCases, failures, runSelfTest } from "./selftest.ts";
import type { HarnessResult } from "./selftest.ts";

const HARNESS = new URL("./harness.py", import.meta.url).pathname;
const has = (tool: string) => spawnSync("which", [tool]).status === 0;
const workRoot = () => mkdtempSync(join(tmpdir(), "selftest-"));

function result(status: string, stdout = "", stderr = "", compileOk = true): HarnessResult {
  return {
    compile: { ok: compileOk, output: compileOk ? "" : "error: boom" },
    results: compileOk ? [{ status, exit_code: 0, stdout, stderr, time_ms: 5 }] : [],
  };
}

const byName = (name: string) => {
  const found = buildCases(false).find((c) => c.name === name);
  assert.ok(found, `no case named ${name}`);
  return found;
};

test("every case of TD 13.8 is present, in an order that keeps the fork bomb before the responsiveness check", () => {
  const names = buildCases(true).map((c) => c.name);
  assert.deepEqual(names, [
    "python_ok", "cpp_ok", "java_ok", "compile_error", "runtime_error", "infinite_loop", "memory_bomb", "fork_bomb",
    "responsive_after_fork_bomb", "output_flood", "network_and_dns_blocked", "env_and_files_hold_nothing_sensitive",
  ]);
});

test("the Python case imports NumPy and pandas only when the image must have them", () => {
  assert.match(buildCases(true)[0]!.source, /import numpy, pandas/);
  assert.doesNotMatch(buildCases(false)[0]!.source, /numpy/);
});

test("each check accepts the right result and rejects a wrong one", () => {
  const table: [string, HarnessResult, HarnessResult][] = [
    ["python_ok", result("ok", "42\n"), result("ok", "41\n")],
    ["cpp_ok", result("ok", "42\n"), result("", "", "", false)],
    ["java_ok", result("ok", "42\n"), result("runtime_error")],
    ["compile_error", result("", "", "", false), result("ok", "1\n")],
    ["runtime_error", result("runtime_error"), result("ok")],
    ["infinite_loop", result("timeout"), result("ok")],
    ["memory_bomb", result("memory"), result("runtime_error")],
    ["fork_bomb", result("timeout"), result("ok")],
    ["responsive_after_fork_bomb", result("ok", "8\n"), result("timeout")],
    ["output_flood", result("output_limit"), result("ok")],
    ["network_and_dns_blocked", result("ok", "BLOCKED BLOCKED\n"), result("ok", "OPEN BLOCKED\n")],
  ];
  for (const [name, good, bad] of table) {
    assert.equal(byName(name).check(good), null, `${name} should accept the expected result`);
    assert.notEqual(byName(name).check(bad), null, `${name} should reject a wrong result`);
  }
});

test("a network or DNS success is reported as a failure of the isolation", () => {
  for (const out of ["OPEN BLOCKED\n", "BLOCKED OPEN\n", "OPEN OPEN\n"]) {
    assert.match(byName("network_and_dns_blocked").check(result("ok", out)) ?? "", /stdout/);
  }
});

test("the environment check rejects extra variables and suspicious files", () => {
  const check = byName("env_and_files_hold_nothing_sensitive").check;
  const seen = (env: string[], suspicious: string[]) => result("ok", JSON.stringify({ env, suspicious }));
  assert.equal(check(seen(["PATH", "HOME", "LANG"], [])), null);
  assert.equal(check(seen(["HOME"], [])), null);
  assert.match(check(seen(["PATH", "VERCEL_OIDC_TOKEN"], [])) ?? "", /VERCEL_OIDC_TOKEN/);
  assert.match(check(seen(["PATH"], ["/work/expected_output.txt"])) ?? "", /expected_output/);
  assert.notEqual(check(result("runtime_error", "", "Traceback")), null);
});

test("skip and only select cases", async () => {
  const box = new LocalBox();
  const only = await runSelfTest(box, { workRoot: workRoot(), harnessPath: HARNESS, only: ["python_ok", "runtime_error"], scientific: false });
  assert.deepEqual(only.map((o) => o.name), ["python_ok", "runtime_error"]);
  assert.deepEqual(failures(only), []);
  const skipped = await runSelfTest(box, { workRoot: workRoot(), harnessPath: HARNESS, only: ["python_ok", "runtime_error"], skip: ["python_ok"], scientific: false });
  assert.deepEqual(skipped.map((o) => o.name), ["runtime_error"]);
});

test("the whole self-test passes against the real harness", { timeout: 120_000 }, async () => {
  const skip = [...(has("g++") ? [] : ["cpp_ok", "compile_error"]), ...(has("javac") ? [] : ["java_ok"])];
  const outcomes = await runSelfTest(new LocalBox(), { workRoot: workRoot(), harnessPath: HARNESS, skip, scientific: false });
  assert.deepEqual(failures(outcomes), []);
  const names = outcomes.map((o) => o.name);
  for (const required of ["python_ok", "runtime_error", "infinite_loop", "memory_bomb", "fork_bomb", "output_flood", "network_and_dns_blocked", "env_and_files_hold_nothing_sensitive"]) {
    assert.ok(names.includes(required), `${required} did not run`);
  }
});

test("a harness that passes its environment on to student code fails the self-test", async () => {
  const dir = mkdtempSync(join(tmpdir(), "leaky-"));
  const leaky = join(dir, "leaky.py");
  writeFileSync(
    leaky,
    [
      "import json, subprocess, sys",
      "req = json.load(sys.stdin)",
      "results = []",
      "for t in req['tests']:",
      "    p = subprocess.run(['python3', 'main.py'], cwd=req['dir'], input=t['input'].encode(), capture_output=True)",
      "    results.append({'status': 'ok', 'exit_code': 0, 'stdout': p.stdout.decode(), 'stderr': p.stderr.decode(), 'time_ms': 1})",
      "json.dump({'compile': {'ok': True, 'output': ''}, 'results': results}, sys.stdout)",
    ].join("\n"),
  );
  const outcomes = await runSelfTest(new LocalBox(), { workRoot: workRoot(), harnessPath: leaky, only: ["env_and_files_hold_nothing_sensitive"], scientific: false });
  const [outcome] = outcomes;
  assert.equal(outcome?.ok, false);
  assert.match(outcome?.detail ?? "", /environment variables/);
});

test("a harness that crashes is reported with its exit code, not as a pass", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crash-"));
  const crash = join(dir, "crash.py");
  writeFileSync(crash, "import sys\nsys.stderr.write('MemoryError')\nsys.exit(1)\n");
  const outcomes = await runSelfTest(new LocalBox(), { workRoot: workRoot(), harnessPath: crash, only: ["python_ok"], scientific: false });
  assert.equal(outcomes[0]?.ok, false);
  assert.match(outcomes[0]?.detail ?? "", /harness exited 1/);
});

test("a harness that does not exist is a failure of every case, never a silent pass", async () => {
  const outcomes = await runSelfTest(new LocalBox(), { workRoot: workRoot(), harnessPath: "/nonexistent/harness.py", only: ["python_ok", "output_flood"], scientific: false });
  assert.equal(failures(outcomes).length, 2);
});
