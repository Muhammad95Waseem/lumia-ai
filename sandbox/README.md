# Sandbox image: build, self-test, publish

Everything that makes the pinned Vercel Sandbox image the API runs student code in (TD 8, PRD SBX-16..20, SBX-26, SBX-28).

| File | What it is |
|---|---|
| `harness.py` | Runs one submission against many inputs inside the sandbox. TD Appendix F plus three proven changes (below). |
| `build_snapshot.ts` | Builds the image, takes the snapshot, self-tests it, prints `SNAPSHOT_ID=<id>`. |
| `selftest.ts` | The self-test cases and checks. Pure logic over a `SandboxLike`. |
| `vercel.ts` | The only file that calls `@vercel/sandbox`. |
| `publish_snapshot.ts` | Stores the verified id in the `lumia-api` project and triggers a redeploy. |
| `config.ts` | Pinned runtime, packages and the creation parameters the API uses. |
| `local_box.ts`, `*.test.ts` | Tests, run against this machine instead of a sandbox. |
| `../.github/workflows/snapshot.yml` | Weekly, on changes under `sandbox/`, and on demand. |

## Run it

```
cd sandbox
npm install            # commit the package-lock.json it creates (none is shipped)
npm run typecheck
npm test               # 18 tests; no Vercel account needed

export VERCEL_TOKEN=... VERCEL_TEAM_ID=... VERCEL_PROJECT_ID=...
npm run snapshot       # prints PASS/FAIL per self-test case, then SNAPSHOT_ID=<id>
```

Node 22.12 or later is needed (TypeScript is run directly with `--experimental-strip-types`; only erasable syntax is used).

## Where `SANDBOX_SNAPSHOT_ID` lives

* **Production and preview:** an environment variable of the `lumia-api` Vercel project. `publish_snapshot.ts` writes it, then
  starts a redeploy (a variable change only takes effect in a new deployment). The previous value is kept in
  `SANDBOX_SNAPSHOT_PREVIOUS`.
* **Local development:** `api/.env` (`SANDBOX_SNAPSHOT_ID=<id>`). Run `npm run snapshot` once with your own credentials.
* **GitHub secrets** used by the workflow: `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`, and a new optional one,
  `VERCEL_DEPLOY_HOOK_URL` (a Deploy Hook of `lumia-api`; without it the redeploy is a manual step).
* **Rollback:** set `SANDBOX_SNAPSHOT_ID` to the value of `SANDBOX_SNAPSHOT_PREVIOUS` and redeploy.

## What the self-test proves

It runs on a sandbox created **from the snapshot** with the API's own parameters (1 vCPU, 2 GB, network policy deny-all,
not persistent, 180 s), through the harness exactly as the API calls it.

| Case | Expected |
|---|---|
| `python_ok` (imports NumPy and pandas), `cpp_ok`, `java_ok` | output `42`, status `ok` |
| `compile_error` | compile failure reported, no test results |
| `runtime_error` | `runtime_error` |
| `infinite_loop` | `timeout` (CPU limit) |
| `memory_bomb` | `memory` |
| `fork_bomb` | contained; the harness still returns a result |
| `responsive_after_fork_bomb` | the next job runs normally |
| `output_flood` | `output_limit` |
| `network_and_dns_blocked` | no HTTP answer from the internet, DNS lookup fails |
| `env_and_files_hold_nothing_sensitive` | the program sees only `PATH`, `HOME`, `LANG`; no file named like a secret or an expected output |

One deliberate difference from TD 8.6: the snapshot is taken **before** the self-test, not after. The build machine needs
the network to install packages, so the deny-all check cannot run there; testing the snapshot as the API will use it is
also the more faithful test. A failed self-test exits 1 and prints no id, so nothing is published.

## Harness changes (TD Appendix F)

`harness.py` is Appendix F with three changes. Each was proven against the original by running it:

1. **Minimal environment (SBX-26).** The original passed the harness's whole environment to student code. Proof: a canary
   variable set for the harness was printed by the student program. Now the program sees only `PATH`, `HOME`, `LANG`.
2. **Output to files, not pipes.** The original `capture_output` kept an unbounded copy of a program's output in the
   harness. Proof: an output flood with the harness limited to 700 MB made the harness die with `MemoryError`
   (exit 1), which the API reports as a platform error instead of `output_limit`. Now output goes to files that
   `RLIMIT_FSIZE` caps, and the flood is `output_limit`.
3. **Kill the process group after every run.** The original killed only the child. Proof: a program that forks a
   background process and exits left it sleeping after the harness finished. Now the whole group is killed.

Reproduce: put the Appendix F text in `harness.py` and run `pytest api/tests/practice/test_harness.py`. Four tests fail
(`test_an_output_flood_...`, `test_background_processes_...`, `test_student_code_sees_only_a_minimal_environment`,
`test_cpp_flood_and_environment_...`); with the shipped file all pass. The other 12 behave identically on both.

Not changed, and why: the compile step still runs without a memory limit. That could not be proven a defect here
(a compile bomb needs the real sandbox); the snapshot lease limit (180 s, 2 GB) bounds it.

## UNVERIFIED (gate IG-8)

Nothing below could be checked where this was written (no network, no Vercel account). `npm install && npm run typecheck`
and one run of the workflow settle all of it. A wrong value fails the build; none falls back to a guess.

* `@vercel/sandbox` 3.9.1 calls in `vercel.ts`: `Sandbox.create` options (`runtime`, `source`, `timeout`, `resources`,
  `networkPolicy`, credentials), `runCommand({ cmd, args, sudo })`, `writeFiles`, `snapshot()`, `stop()`.
* The runtime id `python3.13`, the packages `java-21-amazon-corretto-devel` and `gcc-c++` (dnf), and `numpy==2.3.2`,
  `pandas==2.3.2` (pip; versions from memory, check with `python3 -m pip index versions numpy`).
* That `pip install` as root is visible to the unprivileged sandbox user (the self-test `python_ok` imports both).
* The Vercel REST routes and fields in `publish_snapshot.ts`, and the action tags in `snapshot.yml` (pin to SHAs).
* The Hobby quotas used by the month guard in `api/app/sandbox.py` (5,000 creations, 5 CPU hours, 420 GB-hours).
* Java was not run where this was written (no `javac`): its harness path and the `java_ok` case are untested here.

## Limits (SBX-17)

CPU 5 s per test (Java 10 s), wall 10 s, memory 256 MB (Java 512 MB, set with `-Xmx`), compile 20 s, whole job 60 s,
output 64 KB (the file cap is 4x that), source 100 KB, 64 processes.
