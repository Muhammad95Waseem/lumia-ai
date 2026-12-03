// Builds the pinned sandbox image, self-tests it and prints its identifier (TD 8.6; PRD SBX-19).
//
// Order differs from TD 8.6 on one point, on purpose: the snapshot is taken first and the self-test runs on a sandbox
// created FROM it with network policy deny-all, the way the API creates sandboxes. The build machine itself needs the
// network to install packages, so the network and DNS check could not run there. A failed self-test exits 1 and
// prints no identifier, so the workflow leaves the previous snapshot in place.
import { appendFileSync, readFileSync } from "node:fs";

import { HARNESS_PATH, PIP_PACKAGES, SYSTEM_PACKAGES, WORK_ROOT } from "./config.ts";
import { failures, runSelfTest } from "./selftest.ts";
import type { CommandResult } from "./selftest.ts";
import { createBuildBox, createTestBox } from "./vercel.ts";
import type { BuildBox } from "./vercel.ts";

async function must(step: string, result: Promise<CommandResult>): Promise<string> {
  const done = await result;
  if (done.exitCode !== 0) throw new Error(`${step} failed (exit ${done.exitCode}): ${done.stderr.slice(-400)}`);
  return done.stdout;
}

async function install(box: BuildBox): Promise<void> {
  await must("install system packages", box.runAsRoot("dnf", ["install", "-y", ...SYSTEM_PACKAGES]));
  await must("install python packages", box.runAsRoot("python3", ["-m", "pip", "install", "--no-cache-dir", ...PIP_PACKAGES]));
  await must("create /opt/lumia", box.runAsRoot("mkdir", ["-p", "/opt/lumia", WORK_ROOT]));
  await box.writeFile("/tmp/harness.py", readFileSync(new URL("./harness.py", import.meta.url), "utf8"));
  await must("install the harness", box.runAsRoot("cp", ["/tmp/harness.py", HARNESS_PATH]));
  await must("set permissions", box.runAsRoot("chmod", ["755", HARNESS_PATH]));
  await must("make /work writable", box.runAsRoot("chmod", ["1777", WORK_ROOT])); // jobs create /work/<uuid> as another user
}

async function versions(box: BuildBox): Promise<string[]> {
  const lines: string[] = [];
  for (const [cmd, args] of [["python3", ["--version"]], ["g++", ["--version"]], ["javac", ["-version"]]] as const) {
    const done = await box.run(cmd, [...args]);
    lines.push(`${cmd}: ${(done.stdout + done.stderr).split("\n")[0]}`);
  }
  return lines;
}

async function main(): Promise<void> {
  const build = await createBuildBox();
  let snapshotId: string;
  try {
    await install(build);
    for (const line of await versions(build)) console.log(line);
    snapshotId = await build.snapshot(); // takes the snapshot and stops the build machine
  } catch (error) {
    await build.stop().catch(() => undefined);
    throw error;
  }
  console.log(`snapshot taken: ${snapshotId}; running the self-test on a sandbox created from it`);
  const test = await createTestBox(snapshotId);
  try {
    const outcomes = await runSelfTest(test);
    for (const o of outcomes) console.log(`${o.ok ? "PASS" : "FAIL"} ${o.name}${o.ok ? "" : `: ${o.detail}`}`);
    const failed = failures(outcomes);
    if (failed.length > 0) throw new Error(`self-test failed (${failed.map((f) => f.name).join(", ")}); the snapshot is not published`);
  } finally {
    await test.stop().catch(() => undefined);
  }
  console.log(`SNAPSHOT_ID=${snapshotId}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `snapshot_id=${snapshotId}\n`);
}

main().catch((error: unknown) => {
  console.error(String(error));
  process.exit(1);
});
