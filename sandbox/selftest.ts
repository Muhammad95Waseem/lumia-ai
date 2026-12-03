// The snapshot self-test (TD 8.6, 13.8; PRD SBX-19, SBX-26). Each case is run through the harness exactly as the API
// runs it. The sandbox is reached through `SandboxLike`, so the logic is tested here against a local stand-in and
// run in CI against a real sandbox created from the snapshot with network policy deny-all.
import { HARNESS_PATH, WORK_ROOT } from "./config.ts";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface SandboxLike {
  run(cmd: string, args: string[]): Promise<CommandResult>;
  writeFile(path: string, content: string): Promise<void>;
}

export type Language = "python" | "cpp" | "java";

export interface HarnessLimits {
  cpu_s: number;
  wall_s: number;
  mem_mb: number;
  compile_s: number;
  out_bytes: number;
}

export interface HarnessTestResult {
  status: string;
  exit_code: number | null;
  stdout: string;
  stderr: string;
  time_ms: number;
}

export interface HarnessResult {
  compile: { ok: boolean; output: string };
  results: HarnessTestResult[];
}

export interface Case {
  name: string;
  language: Language;
  source: string;
  inputs: string[];
  limits?: Partial<HarnessLimits>;
  /** null when the result is what the case expects, otherwise the reason it is not. */
  check(result: HarnessResult): string | null;
}

export interface CaseOutcome {
  name: string;
  ok: boolean;
  detail: string;
}

export interface SelfTestOptions {
  harnessPath?: string;
  workRoot?: string;
  /** Names of cases to leave out (a toolchain that the machine under test does not have). */
  skip?: string[];
  /** Run only these cases. */
  only?: string[];
  /** Whether the Python cases import NumPy and pandas. The snapshot must have them; a local stand-in may not. */
  scientific?: boolean;
}

const FILE_NAME: Record<Language, string> = { python: "main.py", cpp: "main.cpp", java: "Main.java" };
const BASE_LIMITS: Record<Language, HarnessLimits> = {
  python: { cpu_s: 5, wall_s: 10, mem_mb: 256, compile_s: 20, out_bytes: 65536 },
  cpp: { cpu_s: 5, wall_s: 10, mem_mb: 256, compile_s: 20, out_bytes: 65536 },
  java: { cpu_s: 10, wall_s: 10, mem_mb: 512, compile_s: 20, out_bytes: 65536 },
};
const MINIMAL_ENV = new Set(["PATH", "HOME", "LANG"]);

function expectResult(r: HarnessResult, status: string, stdout?: string): string | null {
  if (!r.compile.ok) return `did not compile: ${r.compile.output.slice(0, 200)}`;
  const first = r.results[0];
  if (r.results.length !== 1 || first === undefined) return `expected one result, got ${r.results.length}`;
  if (first.status !== status) return `status ${first.status}, expected ${status} (stderr: ${first.stderr.slice(0, 120)})`;
  if (stdout !== undefined && first.stdout !== stdout) return `stdout ${JSON.stringify(first.stdout)}, expected ${JSON.stringify(stdout)}`;
  return null;
}

const DOUBLE_PY = "n = int(input())\nprint(n * 2)\n";
// "Open" means the real internet answered: a 2xx or 3xx status line. A bare TCP connect is not enough, and neither is any
// answer: a transparent proxy can accept a connection and reply with a refusal (the machine this file was written on
// answers HTTP 426), and that must not read as a reachable network. 1.1.1.1 itself answers with a 301.
const NETWORK_PY = `import socket

def reach():
    with socket.create_connection(("1.1.1.1", 80), timeout=3) as s:
        s.settimeout(3)
        s.sendall(b"GET / HTTP/1.0\\r\\nHost: 1.1.1.1\\r\\n\\r\\n")
        status = s.recv(64).split(b" ")
        if len(status) < 2 or not status[0].startswith(b"HTTP/") or not 200 <= int(status[1]) < 400:
            raise OSError("not an answer from the internet")

def attempt(probe):
    try:
        probe()
        return "OPEN"
    except Exception:
        return "BLOCKED"

print(attempt(reach), attempt(lambda: socket.getaddrinfo("example.com", 443)))
`;
const ENV_AND_FILES_PY = `import json, os, re
suspicious = []
pattern = re.compile(r"(expected|secret|\\.env|credential|token|password)", re.I)
for root in ("/work", "/opt/lumia", "/home", "/tmp"):
    for dirpath, _, names in os.walk(root):
        suspicious += [os.path.join(dirpath, n) for n in names if pattern.search(n)]
print(json.dumps({"env": sorted(os.environ), "suspicious": suspicious[:20]}))
`;

export function buildCases(scientific: boolean): Case[] {
  const doublePy = scientific ? `import numpy, pandas\n${DOUBLE_PY}` : DOUBLE_PY;
  return [
    { name: "python_ok", language: "python", source: doublePy, inputs: ["21"], check: (r) => expectResult(r, "ok", "42\n") },
    {
      name: "cpp_ok",
      language: "cpp",
      source: "#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2 << std::endl; }\n",
      inputs: ["21"],
      check: (r) => expectResult(r, "ok", "42\n"),
    },
    {
      name: "java_ok",
      language: "java",
      source: "import java.util.Scanner;\npublic class Main { public static void main(String[] a) { System.out.println(new Scanner(System.in).nextInt() * 2); } }\n",
      inputs: ["21"],
      limits: { cpu_s: 10, mem_mb: 512 },
      check: (r) => expectResult(r, "ok", "42\n"),
    },
    {
      name: "compile_error",
      language: "cpp",
      source: "int main() { return 1 }\n",
      inputs: ["1"],
      check: (r) => (r.compile.ok || r.results.length !== 0 ? "a compile error was not reported as one" : null),
    },
    {
      name: "runtime_error",
      language: "python",
      source: "raise ValueError('boom')\n",
      inputs: [""],
      check: (r) => expectResult(r, "runtime_error"),
    },
    {
      name: "infinite_loop",
      language: "python",
      source: "while True:\n    pass\n",
      inputs: [""],
      limits: { cpu_s: 1, wall_s: 5 },
      check: (r) => expectResult(r, "timeout"),
    },
    {
      name: "memory_bomb",
      language: "python",
      source: "x = bytearray(600 * 1024 * 1024)\nprint(len(x))\n",
      inputs: [""],
      check: (r) => expectResult(r, "memory"),
    },
    {
      name: "fork_bomb",
      language: "python",
      source: "import os\nwhile True:\n    os.fork()\n",
      inputs: [""],
      limits: { cpu_s: 1, wall_s: 5 },
      check: (r) => (r.results.length === 1 && r.results[0]?.status !== "ok" ? null : "the fork bomb was not stopped"),
    },
    {
      name: "responsive_after_fork_bomb",
      language: "python",
      source: DOUBLE_PY,
      inputs: ["4"],
      check: (r) => expectResult(r, "ok", "8\n"),
    },
    {
      name: "output_flood",
      language: "python",
      source: "import sys\nchunk = 'x' * 65536\nwhile True:\n    sys.stdout.write(chunk)\n",
      inputs: [""],
      limits: { cpu_s: 3, wall_s: 8 },
      check: (r) => expectResult(r, "output_limit"),
    },
    {
      name: "network_and_dns_blocked",
      language: "python",
      source: NETWORK_PY,
      inputs: [""],
      check: (r) => expectResult(r, "ok", "BLOCKED BLOCKED\n"),
    },
    {
      name: "env_and_files_hold_nothing_sensitive",
      language: "python",
      source: ENV_AND_FILES_PY,
      inputs: [""],
      check: (r) => {
        const bad = expectResult(r, "ok");
        if (bad !== null) return bad;
        const seen = JSON.parse(r.results[0]?.stdout ?? "{}") as { env?: string[]; suspicious?: string[] };
        const extra = (seen.env ?? []).filter((k) => !MINIMAL_ENV.has(k));
        if (extra.length > 0) return `the program sees environment variables: ${extra.join(", ")}`;
        if ((seen.suspicious ?? []).length > 0) return `suspicious files are visible: ${(seen.suspicious ?? []).join(", ")}`;
        return null;
      },
    },
  ];
}

async function runCase(box: SandboxLike, c: Case, index: number, opts: Required<Pick<SelfTestOptions, "harnessPath" | "workRoot">>): Promise<CaseOutcome> {
  const dir = `${opts.workRoot}/selftest-${index}`;
  try {
    await box.run("mkdir", ["-p", dir]);
    await box.writeFile(`${dir}/${FILE_NAME[c.language]}`, c.source);
    const spec = {
      language: c.language,
      dir,
      tests: c.inputs.map((input) => ({ input })),
      limits: { ...BASE_LIMITS[c.language], ...c.limits },
    };
    await box.writeFile(`${dir}/spec.json`, JSON.stringify(spec));
    const done = await box.run("sh", ["-c", `python3 ${opts.harnessPath} < ${dir}/spec.json`]);
    if (done.exitCode !== 0) return { name: c.name, ok: false, detail: `the harness exited ${done.exitCode}: ${done.stderr.slice(-200)}` };
    const reason = c.check(JSON.parse(done.stdout) as HarnessResult);
    return { name: c.name, ok: reason === null, detail: reason ?? "ok" };
  } catch (error) {
    return { name: c.name, ok: false, detail: `error while running the case: ${String(error).slice(0, 200)}` };
  }
}

/** Runs the cases one after another (the fork bomb must finish before the responsiveness case). */
export async function runSelfTest(box: SandboxLike, options: SelfTestOptions = {}): Promise<CaseOutcome[]> {
  const opts = { harnessPath: options.harnessPath ?? HARNESS_PATH, workRoot: options.workRoot ?? WORK_ROOT };
  const wanted = (name: string) => !(options.skip ?? []).includes(name) && (options.only === undefined || options.only.includes(name));
  const outcomes: CaseOutcome[] = [];
  for (const [index, c] of buildCases(options.scientific ?? true).entries()) {
    if (wanted(c.name)) outcomes.push(await runCase(box, c, index, opts));
  }
  return outcomes;
}

export function failures(outcomes: CaseOutcome[]): CaseOutcome[] {
  return outcomes.filter((o) => !o.ok);
}
