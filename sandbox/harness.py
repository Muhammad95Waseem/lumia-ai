#!/usr/bin/env python3
"""Runs one submission against many inputs inside the sandbox.
stdin : {"language": "python|cpp|java", "dir": "/work/<job>", "tests": [{"input": "..."}],
         "limits": {"cpu_s": 5, "wall_s": 10, "mem_mb": 256, "compile_s": 20, "out_bytes": 65536}}
stdout: {"compile": {"ok": bool, "output": str}, "results": [{"status", "exit_code", "stdout", "stderr", "time_ms"}]}
The harness never sees expected outputs. Judging happens in the API.

This is TD Appendix F with three changes, each proven against the original by running it (sandbox/README.md, section
"Harness changes"). Everything else is unchanged.
  1. The program and the compiler run with a minimal environment (PRD SBX-26). The original passed the harness's whole
     environment on to student code.
  2. Standard output and error go to temporary files, not pipes. With pipes `capture_output` kept an unbounded copy of
     a program's output in this process: a flood made the harness itself die with MemoryError, which the API reports
     as a platform error instead of `output_limit`. With files, RLIMIT_FSIZE (already set below) stops the flood.
  3. After every run the program's whole process group is killed. The original left background processes started by a
     submission running after the test, the job and, with a reused lease, into the next job.
"""
import json, os, resource, signal, subprocess, sys, tempfile, time

req = json.load(sys.stdin)
lang, wd, lim = req["language"], req["dir"], req["limits"]
OUT = lim["out_bytes"]
ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": wd, "LANG": "C.UTF-8"}

def clip(b: bytes) -> str:
    return b[:OUT].decode("utf-8", "replace")

def limits(mem_mb, cpu_s):
    def apply():
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_s, cpu_s + 1))
        resource.setrlimit(resource.RLIMIT_FSIZE, (OUT * 4, OUT * 4))
        resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
        if lang != "java":                      # the JVM reserves address space; it is capped with -Xmx instead
            resource.setrlimit(resource.RLIMIT_AS, (mem_mb << 20, mem_mb << 20))
        os.setsid()
    return apply

def run(cmd, data, wall_s, preexec):
    """Run `cmd` as the leader of its own process group. Returns (returncode, stdout, stderr, stdout_size, timed_out).
    The group is killed afterwards, whatever happened."""
    with tempfile.TemporaryFile() as fin, tempfile.TemporaryFile() as fout, tempfile.TemporaryFile() as ferr:
        fin.write(data)
        fin.seek(0)
        proc = subprocess.Popen(cmd, cwd=wd, stdin=fin, stdout=fout, stderr=ferr, preexec_fn=preexec, env=ENV)
        timed_out = False
        try:
            proc.wait(timeout=wall_s)
        except subprocess.TimeoutExpired:
            timed_out = True
        try:
            os.killpg(proc.pid, signal.SIGKILL)  # the child is a session leader, so its pgid is its pid
        except ProcessLookupError:
            pass
        proc.wait()
        size = fout.seek(0, os.SEEK_END)
        fout.seek(0)
        ferr.seek(0)
        return proc.returncode, fout.read(OUT + 1), ferr.read(OUT + 1), size, timed_out

COMPILE = {"cpp": ["g++", "-O2", "-std=c++17", "-o", "prog", "main.cpp"], "java": ["javac", "Main.java"]}
RUN = {"python": ["python3", "main.py"], "cpp": ["./prog"],
       "java": ["java", f"-Xmx{max(64, lim['mem_mb'] - 64)}m", "-Xss512k", "Main"]}

comp = {"ok": True, "output": ""}
if lang in COMPILE:
    code, out, err, _, timed_out = run(COMPILE[lang], b"", lim["compile_s"], os.setsid)
    comp = {"ok": False, "output": "Compilation timed out."} if timed_out else {"ok": code == 0, "output": clip(out + err)}

results = []
for t in req["tests"] if comp["ok"] else []:
    start = time.monotonic()
    code, out, err, size, timed_out = run(RUN[lang], t["input"].encode(), lim["wall_s"], limits(lim["mem_mb"], lim["cpu_s"]))
    ms = int((time.monotonic() - start) * 1000)
    if timed_out:
        results.append({"status": "timeout", "exit_code": None, "stdout": "", "stderr": "", "time_ms": lim["wall_s"] * 1000})
        continue
    if code == -signal.SIGXCPU:
        status = "timeout"
    elif code == -signal.SIGXFSZ or size > OUT:
        status = "output_limit"
    elif code != 0:
        status = "memory" if b"MemoryError" in err or b"OutOfMemoryError" in err or b"bad_alloc" in err else "runtime_error"
    else:
        status = "ok"
    results.append({"status": status, "exit_code": code, "stdout": clip(out), "stderr": clip(err), "time_ms": ms})

json.dump({"compile": comp, "results": results}, sys.stdout)
