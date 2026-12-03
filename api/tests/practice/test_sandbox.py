"""Sandbox client with a fake SDK: slot, lease reuse, month guard, errors, no secrets (TD 13.8; SBX-16..18, 26, 28)."""

import contextlib
import json
from datetime import UTC, datetime, timedelta

import pytest

from app import sandbox
from app.errors import AppError
from tests.practice.conftest import PracticeDB

GOOD = {
    "compile": {"ok": True, "output": ""},
    "results": [{"status": "ok", "stdout": "1", "stderr": "", "time_ms": 1400}],
}


class FakeFs:
    def __init__(self) -> None:
        self.files: dict[str, str] = {}
        self.dirs: list[str] = []

    async def mkdir(self, path, **kw):
        self.dirs.append(path)

    async def write_text(self, path, text, **kw):
        self.files[path] = text


class FakeBox:
    def __init__(self, out=GOOD, returncode=0, stdout=None, raises=None, name="sbx_1", rm_raises=None):
        self.name, self.fs, self.out, self.returncode, self.raises = name, FakeFs(), out, returncode, raises
        self.stdout = json.dumps(out) if stdout is None else stdout
        self.cmd = None  # the harness command
        self.cmds = []  # every command, in order
        self.rm_raises = rm_raises
        self.stopped = 0

    async def run_command(self, command, args=None, **kw):
        self.cmds.append((command, args))
        if command == "rm":
            if self.rm_raises:
                raise self.rm_raises
            return type("Done", (), {"returncode": 0, "stdout": ""})
        self.cmd = (command, args, kw)
        if self.raises:
            raise self.raises
        return type("Done", (), {"returncode": self.returncode, "stdout": self.stdout})

    async def stop(self, **kw):
        self.stopped += 1


def install(monkeypatch, box=None, create_raises=None):
    seen = {"created": [], "got": []}

    async def create(**kw):
        if create_raises:
            raise create_raises
        seen["created"].append(kw)
        return box

    async def get(**kw):
        seen["got"].append(kw)
        return box

    monkeypatch.setattr(sandbox.vsb, "create_sandbox", create)
    monkeypatch.setattr(sandbox.vsb, "get_sandbox", get)
    return seen


def db(**rpcs) -> PracticeDB:
    return PracticeDB({"acquire_slot": "slot-1", "consume_quotas": None, "release_slot": None, **rpcs})


async def run(database, settings, **kw):
    args = dict(language="python", source="print(1)", inputs=["1"])
    return await sandbox.run_tests(database, settings, "user-12345678", **{**args, **kw})


async def test_new_lease_is_locked_down_guarded_and_slot_is_released(settings, monkeypatch):
    box, d = FakeBox(), db()
    seen = install(monkeypatch, box)
    out = await run(d, settings)
    assert out["compile"]["ok"]
    kw = seen["created"][0]
    assert kw["network_policy"].mode == "deny-all" and kw["persistent"] is False
    assert kw["resources"].vcpus == 1 and kw["resources"].memory == 2048 and kw["execution_time_limit"] == 180
    assert kw["tags"] == {"app": "lumia", "user": "user-123"} and "env" not in kw
    first, second = d.called("consume_quotas")  # creation and memory before the lease, CPU after the run
    month = f"mo:{datetime.now(UTC):%Y-%m}"
    assert [(i["owner"], i["window"], i["activity"], i["limit"], i["n"]) for i in first["p_items"]] == [
        ("global", month, "sandbox_creations", 4000, 1),
        ("global", month, "sandbox_gb_s", 1_209_600, 360),
    ]
    assert second["p_items"][0]["activity"] == "sandbox_cpu_s" and second["p_items"][0]["n"] == 2  # 1.4 s rounds up
    assert d.tables["sandbox_leases"][0]["sandbox_name"] == "sbx_1"
    assert d.calls[-1] == ("release_slot", {"p_resource": "sandbox", "p_slot": "slot-1"})
    acquire = d.called("acquire_slot")[0]
    assert (acquire["p_max_total"], acquire["p_max_per_owner"]) == (2, 1)


async def test_only_inputs_and_source_enter_the_sandbox(settings, monkeypatch):
    box = FakeBox()
    install(monkeypatch, box)
    await run(db(), settings, language="java", source="class Main {}", inputs=["a", "b"])
    (path,) = box.fs.files
    assert path.endswith("/Main.java") and path.startswith("/work/")
    command, args, kw = box.cmd
    spec = json.loads(kw["input"])
    assert (command, args) == ("python3", ["/opt/lumia/harness.py"]) and kw["kill_after"] == 60
    assert spec["tests"] == [{"input": "a"}, {"input": "b"}]
    assert spec["limits"] == {"cpu_s": 10, "wall_s": 10, "mem_mb": 512, "compile_s": 20, "out_bytes": 65536}
    assert "expected" not in kw["input"]


async def test_limits_per_language():
    assert sandbox.LIMITS["python"] == sandbox.LIMITS["cpp"] == {"cpu_s": 5, "wall_s": 10, "mem_mb": 256}
    assert sandbox.GUARD_LIMIT == {"sandbox_creations": 4000, "sandbox_cpu_s": 14400, "sandbox_gb_s": 1_209_600}


async def test_a_live_lease_is_reused_without_a_new_creation(settings, monkeypatch):
    box = FakeBox()
    seen = install(monkeypatch, box)
    soon = (datetime.now(UTC) + timedelta(seconds=60)).isoformat()
    d = db()
    d.tables["sandbox_leases"] = [{"user_id": "user-12345678", "sandbox_name": "sbx_1", "expires_at": soon}]
    await run(d, settings)
    assert seen["created"] == [] and seen["got"] == [{"name": "sbx_1"}]
    assert [i["activity"] for c in d.called("consume_quotas") for i in c["p_items"]] == ["sandbox_cpu_s"]


async def test_a_lease_with_less_than_twenty_seconds_left_is_replaced(settings, monkeypatch):
    box = FakeBox(name="sbx_2")
    seen = install(monkeypatch, box)
    d = db()
    d.tables["sandbox_leases"] = [
        {
            "user_id": "user-12345678",
            "sandbox_name": "old",
            "expires_at": (datetime.now(UTC) + timedelta(seconds=10)).isoformat(),
        }
    ]
    await run(d, settings)
    assert len(seen["created"]) == 1 and seen["got"] == []
    assert d.tables["sandbox_leases"][0]["sandbox_name"] == "sbx_2"


async def test_a_vanished_lease_falls_back_to_a_new_sandbox(settings, monkeypatch):
    box = FakeBox()
    seen = install(monkeypatch, box)

    async def gone(**kw):
        raise sandbox.SandboxError("gone")

    monkeypatch.setattr(sandbox.vsb, "get_sandbox", gone)
    d = db()
    d.tables["sandbox_leases"] = [
        {
            "user_id": "user-12345678",
            "sandbox_name": "old",
            "expires_at": (datetime.now(UTC) + timedelta(seconds=90)).isoformat(),
        }
    ]
    await run(d, settings)
    assert len(seen["created"]) == 1


async def test_month_guard_blocks_a_new_lease_and_nothing_else_is_touched(settings, monkeypatch):
    seen = install(monkeypatch, FakeBox())
    d = db(consume_quotas="sandbox_creations:mo:2026-11")
    with pytest.raises(AppError) as e:
        await run(d, settings)
    assert (e.value.status, e.value.code) == (503, "sandbox_unavailable")
    assert seen["created"] == [] and d.calls[-1][0] == "release_slot"


async def test_cpu_guard_trips_at_80_percent(settings, monkeypatch):
    seen = install(monkeypatch, FakeBox())
    d = db()
    d.tables["usage_quotas"] = [
        {"owner": "global", "window_key": f"mo:{datetime.now(UTC):%Y-%m}", "activity": "sandbox_cpu_s", "used": 14400}
    ]
    with pytest.raises(AppError) as e:
        await run(d, settings)
    assert e.value.code == "sandbox_unavailable" and seen["created"] == [] and d.called("consume_quotas") == []
    d.tables["usage_quotas"][0]["used"] = 14399
    await run(d, settings)  # below the guard: allowed


async def test_creation_refused_by_the_platform_is_unavailable_and_refunded(settings, monkeypatch):
    install(monkeypatch, create_raises=sandbox.SandboxError("quota"))
    d = db()
    with pytest.raises(AppError) as e:
        await run(d, settings)
    assert (e.value.status, e.value.code) == (503, "sandbox_unavailable")
    assert [p["p_activity"] for p in d.called("refund_quota")] == ["sandbox_creations", "sandbox_gb_s"]
    assert d.calls[-1][0] == "release_slot"


async def test_platform_error_while_running_is_never_a_verdict(settings, monkeypatch):
    box = FakeBox(raises=sandbox.SandboxError("vm lost"))
    install(monkeypatch, box)
    d = db()
    with pytest.raises(AppError) as e:
        await run(d, settings)
    assert (e.value.status, e.value.code) == (503, "sandbox_unavailable")
    assert box.stopped == 1 and d.tables["sandbox_leases"] == [] and d.calls[-1][0] == "release_slot"


async def test_harness_failures_are_502_and_the_sandbox_is_stopped(settings, monkeypatch):
    for box in (
        FakeBox(returncode=1),
        FakeBox(stdout="not json"),
        FakeBox(stdout="[]"),
        FakeBox(stdout='{"results": []}'),
        FakeBox(stdout=""),
    ):
        install(monkeypatch, box)
        d = db()
        with pytest.raises(AppError) as e:
            await run(d, settings)
        assert (e.value.status, e.value.code) == (502, "sandbox_error")
        assert box.stopped == 1 and d.calls[-1][0] == "release_slot"


async def test_a_failing_stop_does_not_hide_the_cause(settings, monkeypatch):
    box = FakeBox(returncode=1)

    async def broken_stop(**kw):
        raise RuntimeError("stop failed")

    box.stop = broken_stop
    install(monkeypatch, box)
    with pytest.raises(AppError) as e:
        await run(db(), settings)
    assert e.value.code == "sandbox_error"


async def test_second_job_of_the_same_user_is_refused(settings, monkeypatch):
    install(monkeypatch, FakeBox())
    with pytest.raises(AppError) as e:
        await run(db(acquire_slot="owner_busy"), settings)
    assert (e.value.status, e.value.code) == (409, "job_in_progress")


async def test_full_pool_waits_then_reports_busy(settings, monkeypatch):
    install(monkeypatch, FakeBox())
    real_sleep = sandbox.asyncio.sleep

    async def short_sleep(_):
        await real_sleep(0.02)

    monkeypatch.setattr(sandbox.asyncio, "sleep", short_sleep)
    monkeypatch.setattr(sandbox, "QUEUE_WAIT_SECONDS", 0.05)
    d = db(acquire_slot="busy")
    with pytest.raises(AppError) as e:
        await run(d, settings)
    assert (e.value.status, e.value.code) == (503, "sandbox_busy")
    assert len(d.called("acquire_slot")) >= 2 and d.called("release_slot") == []  # no slot was ever held


async def test_a_waiting_job_gets_the_slot_when_one_frees_up(settings, monkeypatch):
    install(monkeypatch, FakeBox())
    answers = iter(["busy", "busy", "slot-9"])

    async def no_wait(_):
        return None

    monkeypatch.setattr(sandbox.asyncio, "sleep", no_wait)
    d = db(acquire_slot=lambda p: next(answers))
    await run(d, settings)
    assert d.calls[-1] == ("release_slot", {"p_resource": "sandbox", "p_slot": "slot-9"})


async def test_input_validation(settings, monkeypatch):
    seen = install(monkeypatch, FakeBox())
    d = db()
    with pytest.raises(AppError) as e:
        await run(d, settings, language="ruby")
    assert (e.value.status, e.value.code) == (422, "unsupported_language")
    for source in ("", "   \n", "x" * 100_001):
        with pytest.raises(AppError) as e:
            await run(d, settings, source=source)
        assert (e.value.status, e.value.code) == (422, "validation_error")
    await run(d, settings, source="x" * 100_000)  # exactly the cap is allowed
    assert d.called("acquire_slot") != [] and len(seen["created"]) == 1  # the invalid ones never took a slot


async def test_source_is_only_ever_logged_as_a_hash(settings, monkeypatch, caplog):
    install(monkeypatch, FakeBox())
    caplog.set_level("INFO", logger="lumia")
    await run(db(), settings, source="print('super secret answer')")
    text = " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    assert "super secret" not in text and sandbox.source_hash("print('super secret answer')")[:16] in text


def test_source_hash_is_stable_and_sha256():
    assert sandbox.source_hash("a") == "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"


async def test_the_job_directory_is_wiped_after_every_job(settings, monkeypatch):
    """PRD SBX-16: the next job of a reused lease must not find this job's source or files."""
    for box in (FakeBox(), FakeBox(returncode=1), FakeBox(raises=sandbox.SandboxError("vm lost"))):
        install(monkeypatch, box)
        with contextlib.suppress(AppError):  # the failing boxes raise; the wipe must still have happened
            await run(db(), settings)
        (written,) = box.fs.files
        job_dir = written.rsplit("/", 1)[0]
        assert job_dir.startswith("/work/")
        assert box.cmds[0][0] == "python3" and box.cmds[-1] == ("rm", ["-rf", job_dir])  # wiped after the harness ran


async def test_a_failing_wipe_does_not_hide_the_result(settings, monkeypatch):
    box = FakeBox(rm_raises=sandbox.SandboxError("gone"))
    install(monkeypatch, box)
    out = await run(db(), settings)
    assert out["compile"]["ok"] and box.stopped == 0  # the job succeeded; a wipe that cannot run is not an error
