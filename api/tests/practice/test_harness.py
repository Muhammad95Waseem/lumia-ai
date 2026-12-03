"""sandbox/harness.py run for real as a subprocess (TD Appendix F; PRD SBX-17, SBX-26). Linux only, like the sandbox.

C++ and Java tests are skipped when the toolchain is missing. The fork bomb and the network attempt are part of the
snapshot self-test (sandbox/selftest.ts), where a disposable machine absorbs the damage.
"""

import json
import os
import resource
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

HARNESS = Path(__file__).resolve().parents[3] / "sandbox" / "harness.py"
SOURCE_NAME = {"python": "main.py", "cpp": "main.cpp", "java": "Main.java"}

if not sys.platform.startswith("linux"):
    pytest.skip("the harness uses Linux resource limits and process groups", allow_module_level=True)


def run_harness(
    code, language="python", inputs=("",), *, cpu_s=5, wall_s=10, mem_mb=256, out_bytes=65536, env=None, preexec=None
):
    """Returns (completed process, parsed json or None)."""
    with tempfile.TemporaryDirectory(prefix="job") as wd:
        Path(wd, SOURCE_NAME[language]).write_text(code)
        spec = {
            "language": language,
            "dir": wd,
            "tests": [{"input": i} for i in inputs],
            "limits": {"cpu_s": cpu_s, "wall_s": wall_s, "mem_mb": mem_mb, "compile_s": 20, "out_bytes": out_bytes},
        }
        done = subprocess.run(
            [sys.executable, str(HARNESS)],
            input=json.dumps(spec).encode(),
            capture_output=True,
            timeout=90,
            env=env,
            preexec_fn=preexec,
        )
    return done, (json.loads(done.stdout) if done.returncode == 0 else None)


def results(code, **kw):
    done, out = run_harness(code, **kw)
    assert done.returncode == 0, done.stderr.decode()[-500:]
    return out["results"]


def need(tool):
    if shutil.which(tool) is None:
        pytest.skip(f"{tool} is not installed")


def test_each_input_runs_separately_and_the_shape_is_the_documented_one():
    done, out = run_harness("print(int(input()) * 2)\n", inputs=["1", "20"])
    assert done.returncode == 0 and set(out) == {"compile", "results"} and out["compile"] == {"ok": True, "output": ""}
    assert [(r["status"], r["stdout"], r["exit_code"]) for r in out["results"]] == [("ok", "2\n", 0), ("ok", "40\n", 0)]
    keys = {"status", "exit_code", "stdout", "stderr", "time_ms"}
    assert all(set(r) == keys and isinstance(r["time_ms"], int) for r in out["results"])


def test_a_crash_is_a_runtime_error_and_does_not_stop_the_other_inputs():
    code = "n = int(input())\nif n == 0:\n    raise ValueError('boom')\nprint(n)\n"
    first, second = results(code, inputs=["0", "7"])
    assert (first["status"], first["exit_code"]) == ("runtime_error", 1) and "ValueError: boom" in first["stderr"]
    assert (second["status"], second["stdout"]) == ("ok", "7\n")


def test_cpu_time_is_limited_and_reported_as_a_timeout():
    start = time.monotonic()
    (r,) = results("while True:\n    pass\n", cpu_s=1, wall_s=10)
    assert (r["status"], r["exit_code"]) == ("timeout", -24) and time.monotonic() - start < 6  # SIGXCPU


def test_wall_time_is_limited_and_reported_as_a_timeout():
    start = time.monotonic()
    (r,) = results("import time\ntime.sleep(60)\n", wall_s=1)
    assert (r["status"], r["exit_code"], r["time_ms"]) == ("timeout", None, 1000) and time.monotonic() - start < 6


def test_memory_over_the_limit_is_a_memory_verdict():
    (r,) = results("x = bytearray(400 * 1024 * 1024)\nprint(len(x))\n", mem_mb=256)
    assert r["status"] == "memory" and "MemoryError" in r["stderr"]


def test_output_over_the_cap_is_an_output_limit_and_is_clipped():
    (r,) = results("print('y' * 150)\n", out_bytes=100)
    assert r["status"] == "output_limit" and len(r["stdout"]) == 100


def test_stderr_is_clipped_to_the_cap_too():
    (r,) = results("import sys\nsys.stderr.write('e' * 150)\nprint('fine')\n", out_bytes=100)
    assert r["status"] == "ok" and len(r["stderr"]) == 100


def test_an_output_flood_is_a_verdict_and_cannot_exhaust_the_harness_memory():
    """Changed from Appendix F: with pipes the harness buffered the whole flood and died with MemoryError."""
    flood = "import sys\nchunk = 'x' * 65536\nwhile True:\n    sys.stdout.write(chunk)\n"

    def small_harness():  # the harness process itself may use at most 600 MB of address space
        resource.setrlimit(resource.RLIMIT_AS, (600 << 20, 600 << 20))

    done, out = run_harness(flood, preexec=small_harness)
    assert done.returncode == 0, done.stderr.decode()[-300:]
    (r,) = out["results"]
    assert r["status"] == "output_limit" and len(r["stdout"]) == 65536


def test_student_code_sees_only_a_minimal_environment():
    """Changed from Appendix F (PRD SBX-26): the harness's environment was passed on to the student's program."""
    code = "import os\nprint(','.join(sorted(os.environ)))\nprint(os.environ.get('LUMIA_CANARY', 'absent'))\n"
    env = {**os.environ, "LUMIA_CANARY": "secret-token", "VERCEL_OIDC_TOKEN": "t0ken", "AWS_SECRET_ACCESS_KEY": "k"}
    (r,) = results(code, env=env)
    keys, canary = r["stdout"].split("\n")[:2]
    assert set(keys.split(",")) <= {"PATH", "HOME", "LANG"} and canary == "absent"
    assert "secret-token" not in r["stdout"] + r["stderr"] and "t0ken" not in r["stdout"]


def alive(pid):
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] not in ("Z", "X")
    except FileNotFoundError:
        return False


def test_background_processes_of_a_submission_do_not_outlive_its_run(tmp_path):
    """Changed from Appendix F: such processes kept running after the test and the job."""
    marker = tmp_path / "pid"
    code = (
        "import os\npid = os.fork()\nif pid == 0:\n    os.close(0); os.close(1); os.close(2)\n"
        "    import time; time.sleep(60); os._exit(0)\n"
        f"open({str(marker)!r}, 'w').write(str(pid))\nprint('42')\n"
    )
    (r,) = results(code)
    assert (r["status"], r["stdout"]) == ("ok", "42\n")
    pid = int(marker.read_text())
    for _ in range(20):  # the kernel needs a moment to deliver the signal
        if not alive(pid):
            break
        time.sleep(0.1)
    assert not alive(pid)


def test_a_program_that_never_reads_a_large_input_does_not_hang_the_harness():
    (r,) = results("print('done')\n", inputs=["z" * 2_000_000], wall_s=5)
    assert (r["status"], r["stdout"]) == ("ok", "done\n")


def test_output_that_is_not_utf8_is_replaced_not_fatal():
    (r,) = results("import sys\nsys.stdout.buffer.write(b'a\\xffb')\n")
    assert r["status"] == "ok" and r["stdout"] == "a\ufffdb"


def test_an_unusable_request_is_a_nonzero_exit_so_the_api_reports_a_platform_error():
    done = subprocess.run([sys.executable, str(HARNESS)], input=b"not json", capture_output=True, timeout=30)
    assert done.returncode != 0


def test_cpp_compile_error_is_a_normal_result_with_no_test_results():
    need("g++")
    done, out = run_harness("int main() { return 1 }\n", language="cpp", inputs=["1", "2"])
    assert done.returncode == 0 and out["compile"]["ok"] is False and "error" in out["compile"]["output"]
    assert out["results"] == []


def test_cpp_program_is_compiled_once_and_run_per_input():
    need("g++")
    code = "#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2 << std::endl; }\n"
    done, out = run_harness(code, language="cpp", inputs=["3", "5"])
    assert out["compile"]["ok"] and [(r["status"], r["stdout"]) for r in out["results"]] == [
        ("ok", "6\n"),
        ("ok", "10\n"),
    ]


def test_cpp_flood_and_environment_follow_the_same_rules():
    need("g++")
    flood = '#include <cstdio>\nint main() { for (;;) fputs("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", stdout); }\n'
    (r,) = results(flood, language="cpp")
    assert r["status"] == "output_limit"
    env_code = (
        "#include <cstdio>\n#include <cstdlib>\n"
        'int main() { const char* v = getenv("LUMIA_CANARY"); puts(v ? v : "absent"); }\n'
    )
    (r2,) = results(env_code, language="cpp", env={**os.environ, "LUMIA_CANARY": "secret"})
    assert r2["stdout"] == "absent\n"


def test_java_program_compiles_and_runs():
    need("javac")
    code = "public class Main { public static void main(String[] a) { System.out.println(6 * 7); } }\n"
    done, out = run_harness(code, language="java", cpu_s=10, mem_mb=512)
    assert out["compile"]["ok"] and (out["results"][0]["status"], out["results"][0]["stdout"]) == ("ok", "42\n")
