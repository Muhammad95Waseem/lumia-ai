// A stand-in for a sandbox that runs commands on this machine. Used only by the tests, to run the real harness and
// the real self-test cases without a Vercel account. It is NOT isolated: never point it at untrusted code.
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";

import type { CommandResult, SandboxLike } from "./selftest.ts";

export class LocalBox implements SandboxLike {
  run(cmd: string, args: string[]): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on("data", (b: Buffer) => out.push(b));
      child.stderr.on("data", (b: Buffer) => err.push(b));
      child.on("error", reject);
      // `exit`, not `close`: a background process that kept the pipes open must not make this wait for it.
      child.on("exit", (code) =>
        setTimeout(() => resolve({ exitCode: code ?? -1, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() }), 50),
      );
    });
  }

  async writeFile(path: string, content: string): Promise<void> {
    await writeFile(path, content);
  }
}
