"""Vercel Sandbox client (TD 8, Appendix E; PRD SBX-16..20, SBX-26, SBX-28).

Responsibilities: slot, month guard, lease, upload, run the harness, collect, stop. Verdicts are decided by
`judge.py`; this module returns the raw harness result. A platform failure is never a student verdict.
UNVERIFIED (gate IG-5): every call on `vsb` was written from the TD, not run against a live sandbox.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import math
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from supabase import AsyncClient
from vercel import sandbox as vsb
from vercel.sandbox import NetworkPolicy, SandboxError, SandboxResources

from app.config import Settings
from app.errors import AppError, log
from app.schemas.sandbox import MAX_SOURCE_BYTES

__all__ = ["SandboxError", "run_tests", "source_hash"]

SOURCE_NAME = {"python": "main.py", "cpp": "main.cpp", "java": "Main.java"}
LEASE_SECONDS = 180  # fixed lifetime of one sandbox, no idle timer (SBX-28)
MIN_LEASE_LEFT_SECONDS = 20  # a lease with less time left is not reused
QUEUE_WAIT_SECONDS = 30
SLOT_TTL_SECONDS = 90  # one job is limited to 60 s; the slot of a crashed function frees itself after this
JOB_SECONDS = 60
SANDBOX_MEMORY_MB = 2048
LIMITS = {
    "python": {"cpu_s": 5, "wall_s": 10, "mem_mb": 256},
    "cpp": {"cpu_s": 5, "wall_s": 10, "mem_mb": 256},
    "java": {"cpu_s": 10, "wall_s": 10, "mem_mb": 512},
}
COMPILE_SECONDS = 20
OUTPUT_BYTES = 65536

# UNVERIFIED (gate IG-8): Hobby monthly quotas as stated in PRD SBX-28: 5,000 creations, 5 Active-CPU hours,
# 420 GB-hours. The guard stops new leases at 80% of each.
MONTHLY_CEILING = {"sandbox_creations": 5000, "sandbox_cpu_s": 5 * 3600, "sandbox_gb_s": 420 * 3600}
GUARD_LIMIT = {name: value * 8 // 10 for name, value in MONTHLY_CEILING.items()}  # 4,000 / 14,400 / 1,209,600
LEASE_GB_SECONDS = SANDBOX_MEMORY_MB // 1024 * LEASE_SECONDS  # a lease is billed for 2 GB for its whole life
JAVA_OR_CPP_COMPILE_CPU_SECONDS = 2  # the harness does not time compilation; this estimate is charged instead

Item = dict[str, Any]


def source_hash(source: str) -> str:
    """The only thing about submitted code that may appear in a log line (TD 4.8)."""
    return hashlib.sha256(source.encode()).hexdigest()


def _unavailable() -> AppError:
    return AppError(503, "sandbox_unavailable", "Code execution is temporarily unavailable.")


def _harness_failed() -> AppError:
    return AppError(502, "sandbox_error", "Code execution failed. Please retry.")


def _month_window(now: datetime) -> str:
    return f"mo:{now:%Y-%m}"


def _item(activity: str, n: int, window: str, limit: int) -> Item:
    return {"owner": "global", "window": window, "activity": activity, "limit": limit, "n": n}


async def _refund(db: AsyncClient, items: list[Item]) -> None:
    for it in items:
        await db.rpc(
            "refund_quota",
            {"p_owner": it["owner"], "p_window": it["window"], "p_activity": it["activity"], "p_n": it["n"]},
        ).execute()


async def _acquire_slot(db: AsyncClient, settings: Settings, user_id: str) -> str:
    """One job per user and `sandbox_max_concurrent` for everyone; wait up to 30 s for a free slot."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + QUEUE_WAIT_SECONDS
    while True:
        res = await db.rpc(
            "acquire_slot",
            {
                "p_resource": "sandbox",
                "p_owner": user_id,
                "p_max_total": settings.sandbox_max_concurrent,
                "p_max_per_owner": 1,
                "p_ttl_seconds": SLOT_TTL_SECONDS,
            },
        ).execute()
        if res.data == "owner_busy":
            raise AppError(409, "job_in_progress", "Your previous run is still finishing.")
        if res.data != "busy":
            return cast(str, res.data)
        if loop.time() >= deadline:
            raise AppError(503, "sandbox_busy", "Code execution is busy. Try again in a moment.")
        await asyncio.sleep(1)


async def _cpu_used(db: AsyncClient, window: str) -> int:
    res = (
        await db.table("usage_quotas")
        .select("used")
        .eq("owner", "global")
        .eq("window_key", window)
        .eq("activity", "sandbox_cpu_s")
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data)
    return int(rows[0]["used"]) if rows else 0


async def _charge_creation(db: AsyncClient, now: datetime) -> list[Item]:
    """Month guard (SBX-28, SD4): refuse a new lease at 80% of any monthly quota, else count it."""
    window = _month_window(now)
    if await _cpu_used(db, window) >= GUARD_LIMIT["sandbox_cpu_s"]:
        raise _unavailable()
    items = [
        _item("sandbox_creations", 1, window, GUARD_LIMIT["sandbox_creations"]),
        _item("sandbox_gb_s", LEASE_GB_SECONDS, window, GUARD_LIMIT["sandbox_gb_s"]),
    ]
    res = await db.rpc("consume_quotas", {"p_items": items}).execute()
    if res.data:  # the name of the first counter that is full
        raise _unavailable()
    return items


async def _charge_cpu(db: AsyncClient, now: datetime, language: str, results: list[Any]) -> None:
    """Count the CPU time a finished job used. The job already ran, so the hard ceiling is the limit here;
    the 80% check happens before the next lease is created."""
    ms = sum(int(r["time_ms"]) for r in results if isinstance(r, dict) and isinstance(r.get("time_ms"), int))
    seconds = max(1, math.ceil(ms / 1000))
    if language != "python":
        seconds += JAVA_OR_CPP_COMPILE_CPU_SECONDS
    item = _item("sandbox_cpu_s", seconds, _month_window(now), MONTHLY_CEILING["sandbox_cpu_s"])
    await db.rpc("consume_quotas", {"p_items": [item]}).execute()


async def _lease(db: AsyncClient, settings: Settings, user_id: str, now: datetime) -> vsb.Sandbox:
    """Reuse this user's sandbox while it has at least 20 s left; otherwise create one from the pinned snapshot."""
    res = await db.table("sandbox_leases").select("sandbox_name,expires_at").eq("user_id", user_id).execute()
    rows = cast(list[dict[str, Any]], res.data)
    if rows and datetime.fromisoformat(str(rows[0]["expires_at"])) > now + timedelta(seconds=MIN_LEASE_LEFT_SECONDS):
        with contextlib.suppress(SandboxError):  # stopped or gone: fall through and create a new one
            return await vsb.get_sandbox(name=str(rows[0]["sandbox_name"]))
    charged = await _charge_creation(db, now)
    try:
        box = await vsb.create_sandbox(
            source=vsb.SnapshotSource(type="snapshot", snapshot_id=settings.sandbox_snapshot_id),
            resources=SandboxResources(vcpus=1, memory=SANDBOX_MEMORY_MB),  # memory is in megabytes
            network_policy=NetworkPolicy.deny_all(),  # no egress, DNS included (SBX-16)
            persistent=False,  # the SDK default keeps state between sessions
            execution_time_limit=LEASE_SECONDS,
            tags={"app": "lumia", "user": user_id[:8]},  # operations only; no personal data
        )
    except SandboxError:
        await _refund(db, charged)
        raise
    expires = now + timedelta(seconds=LEASE_SECONDS)
    await (
        db.table("sandbox_leases")
        .upsert({"user_id": user_id, "sandbox_name": box.name, "expires_at": expires.isoformat()})
        .execute()
    )
    return box


async def _discard(db: AsyncClient, box: vsb.Sandbox | None, user_id: str) -> None:
    """Stop the sandbox and forget the lease after any error (SBX-26). Best effort: the 180 s limit is the backstop."""
    if box is None:
        return
    try:
        await box.stop()
    except Exception as exc:  # boundary: the SDK raises several types and a failed stop must not mask the cause
        log.warning("sandbox stop failed", extra={"kind": type(exc).__name__})
    await db.table("sandbox_leases").delete().eq("user_id", user_id).execute()


def _parse(returncode: int | None, stdout: str | None) -> dict[str, Any]:
    if returncode != 0:
        raise _harness_failed()
    try:
        data = json.loads(stdout or "")
    except ValueError:
        raise _harness_failed() from None
    if not isinstance(data, dict):
        raise _harness_failed()
    if not isinstance(data.get("results"), list) or not isinstance(data.get("compile"), dict):
        raise _harness_failed()
    return cast(dict[str, Any], data)


async def _wipe(box: vsb.Sandbox, job_dir: str) -> None:
    """The per-job directory is removed after every job (SBX-16): the next job of a reused lease must not find this
    job's source, compiled program or files. Best effort: a sandbox that is already gone has nothing to wipe."""
    with contextlib.suppress(SandboxError):
        await box.run_command("rm", ["-rf", job_dir])


async def _execute(box: vsb.Sandbox, language: str, source: str, inputs: list[str]) -> dict[str, Any]:
    job_dir = f"/work/{uuid.uuid4().hex}"
    try:
        await box.fs.mkdir(job_dir)
        await box.fs.write_text(f"{job_dir}/{SOURCE_NAME[language]}", source)
        spec = {  # inputs only: expected outputs never enter the sandbox (SBX-27)
            "language": language,
            "dir": job_dir,
            "tests": [{"input": i} for i in inputs],
            "limits": {**LIMITS[language], "compile_s": COMPILE_SECONDS, "out_bytes": OUTPUT_BYTES},
        }
        done = await box.run_command(
            "python3", ["/opt/lumia/harness.py"], input=json.dumps(spec), capture_output=True, kill_after=JOB_SECONDS
        )
        return _parse(done.returncode, done.stdout)
    finally:
        await _wipe(box, job_dir)


async def run_tests(
    db: AsyncClient, settings: Settings, user_id: str, *, language: str, source: str, inputs: list[str]
) -> dict[str, Any]:
    """Run `source` against each input. Returns the harness result; verdicts are decided by the caller.

    Raises 422 for an unsupported language or unusable source, 409 `job_in_progress`, 503 `sandbox_busy`,
    503 `sandbox_unavailable` (platform refused or month guard) and 502 `sandbox_error` (harness failed).
    """
    if language not in SOURCE_NAME:
        raise AppError(422, "unsupported_language", "That language is not supported.")
    if not source.strip() or len(source.encode()) > MAX_SOURCE_BYTES:
        field = {"field": "source", "message": "The source must not be empty and at most 100 KB."}
        raise AppError(422, "validation_error", "The request is not valid.", fields=[field])
    slot = await _acquire_slot(db, settings, user_id)
    box: vsb.Sandbox | None = None
    try:
        box = await _lease(db, settings, user_id, datetime.now(UTC))
        result = await _execute(box, language, source, inputs)
        await _charge_cpu(db, datetime.now(UTC), language, cast(list[Any], result["results"]))
        fingerprint = source_hash(source)[:16]
        log.info("sandbox job", extra={"language": language, "tests": len(inputs), "source_hash": fingerprint})
        return result
    except SandboxError:
        await _discard(db, box, user_id)
        raise _unavailable() from None
    except AppError:
        await _discard(db, box, user_id)
        raise
    finally:
        await db.rpc("release_slot", {"p_resource": "sandbox", "p_slot": slot}).execute()
