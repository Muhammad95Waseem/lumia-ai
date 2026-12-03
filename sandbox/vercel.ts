// The only file that talks to `@vercel/sandbox` 3.9.1 (TD 8.6).
//
// UNVERIFIED (gate IG-8): this package could not be installed where this file was written, so every call below was
// written from the 3.x documentation as remembered, not from the installed package's types. First check:
//   cd sandbox && npm install && npm run typecheck
// then run `snapshot.yml` once. Names to confirm: Sandbox.create (runtime, source, timeout, networkPolicy, token,
// teamId, projectId), runCommand ({ cmd, args, sudo } -> exitCode, stdout(), stderr()), writeFiles, snapshot()
// (-> snapshotId), stop(). A mismatch fails the build; nothing here guesses a fallback.
import { Sandbox } from "@vercel/sandbox";

import { API_CREATION, BUILD_TIMEOUT_MS, RUNTIME, SELFTEST_TIMEOUT_MS } from "./config.ts";
import type { CommandResult, SandboxLike } from "./selftest.ts";

export interface BuildBox extends SandboxLike {
  /** Run a command as root (package installation, creating /opt/lumia). */
  runAsRoot(cmd: string, args: string[]): Promise<CommandResult>;
  /** Stops the sandbox and returns the identifier of the snapshot taken from it. */
  snapshot(): Promise<string>;
  stop(): Promise<void>;
}

export interface TestBox extends SandboxLike {
  stop(): Promise<void>;
}

function credentials(): { token: string; teamId: string; projectId: string } {
  const { VERCEL_TOKEN, VERCEL_TEAM_ID, VERCEL_PROJECT_ID } = process.env;
  if (!VERCEL_TOKEN || !VERCEL_TEAM_ID || !VERCEL_PROJECT_ID) {
    throw new Error("VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID must be set");
  }
  return { token: VERCEL_TOKEN, teamId: VERCEL_TEAM_ID, projectId: VERCEL_PROJECT_ID };
}

function wrap(sandbox: Sandbox) {
  const exec = async (cmd: string, args: string[], sudo: boolean): Promise<CommandResult> => {
    const done = await sandbox.runCommand({ cmd, args, sudo });
    return { exitCode: done.exitCode, stdout: await done.stdout(), stderr: await done.stderr() };
  };
  return {
    run: (cmd: string, args: string[]) => exec(cmd, args, false),
    runAsRoot: (cmd: string, args: string[]) => exec(cmd, args, true),
    writeFile: (path: string, content: string) => sandbox.writeFiles([{ path, content: Buffer.from(content) }]),
    stop: async () => {
      await sandbox.stop();
    },
  };
}

/** The build machine: the base runtime, with network access because packages are installed from the internet. */
export async function createBuildBox(): Promise<BuildBox> {
  const sandbox = await Sandbox.create({ ...credentials(), runtime: RUNTIME, timeout: BUILD_TIMEOUT_MS });
  const base = wrap(sandbox);
  return { ...base, snapshot: async () => (await sandbox.snapshot()).snapshotId };
}

/** The machine the self-test runs on: created from the snapshot with the parameters `app/sandbox.py` uses. */
export async function createTestBox(snapshotId: string): Promise<TestBox> {
  const sandbox = await Sandbox.create({
    ...credentials(),
    source: { type: "snapshot", snapshotId },
    resources: { vcpus: API_CREATION.vcpus },
    networkPolicy: API_CREATION.networkPolicy,
    timeout: SELFTEST_TIMEOUT_MS,
  });
  return wrap(sandbox);
}
