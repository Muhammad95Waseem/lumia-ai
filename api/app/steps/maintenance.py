"""Helpers of the daily cron (TD 4.10, 8.8; Contract 5.3; SD4, SD5). Plain functions, not workflow steps."""

import logging
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from supabase import AsyncClient

from app import limits
from app.config import Settings
from app.errors import AppError
from app.gemini import Gemini
from app.jobs import has_step, run_step

log = logging.getLogger("lumia")

# Month guard: 80% of the Hobby quotas (PRD UL-4): 4,000 creations, 4 CPU-hours, 336 GB-hours.
GUARD_LIMITS = {"sandbox_creations": 4000, "sandbox_cpu_s": 4 * 3600, "sandbox_gb_s": 336 * 3600}
INSIGHT_LOOKBACK_DAYS = 7
REDRIVE_BATCH = 20
RUNNING_STALE = timedelta(minutes=10)
RETRY_BACKOFF = timedelta(minutes=15)  # multiplied by the attempt count


async def keep_alive(db: AsyncClient) -> None:
    await db.table("usage_quotas").select("owner").limit(1).execute()


async def purge(db: AsyncClient) -> dict[str, Any]:
    return cast(dict[str, Any], (await db.rpc("purge_expired", {}).execute()).data)


async def month_guard(db: AsyncClient, now: datetime) -> dict[str, Any]:
    """Read the sandbox counters of SD4 and record the flag row when a ceiling is reached. Never writes counters."""
    window = f"mo:{now:%Y-%m}"
    res = (
        await db.table("usage_quotas")
        .select("activity,used")
        .eq("owner", "global")
        .eq("window_key", window)
        .in_("activity", list(GUARD_LIMITS))
        .execute()
    )
    used = {str(r["activity"]): int(r["used"]) for r in cast(list[dict[str, Any]], res.data)}
    figures = {a: used.get(a, 0) for a in GUARD_LIMITS}
    tripped = [a for a, ceiling in GUARD_LIMITS.items() if figures[a] >= ceiling]
    if tripped:
        await (
            db.table("usage_quotas")
            .upsert(
                {"owner": "global", "window_key": window, "activity": "sandbox_guard", "used": 1},
                on_conflict="owner,window_key,activity",
            )
            .execute()
        )
        log.warning("sandbox month guard reached", extra={"tripped": ",".join(tripped)})
    return {**figures, "tripped": tripped}


async def redrive_topic_matches(
    db: AsyncClient, cfg: Settings, ai: Gemini, now: datetime, batch: int = REDRIVE_BATCH
) -> dict[str, int]:
    """Re-run `match-topics` for jobs whose Workflow did not start or finish (DSH-T4). Failed jobs wait longer after
    each attempt; the step itself dead-letters a job after the third."""
    res = (
        await db.table("topic_match_jobs")
        .select("user_id,event_id,status,attempts,updated_at")
        .in_("status", ["queued", "failed", "running"])
        .order("updated_at")
        .limit(100)
        .execute()
    )
    due: list[dict[str, Any]] = []
    for job in cast(list[dict[str, Any]], res.data):
        age = now - datetime.fromisoformat(str(job["updated_at"]))
        wait = {"queued": timedelta(minutes=5), "running": RUNNING_STALE}.get(
            str(job["status"]), RETRY_BACKOFF * max(int(job["attempts"]), 1)
        )
        if age >= wait:
            due.append(job)
    done = failed = 0
    for job in due[:batch]:
        try:
            await run_step(db, cfg, ai, "match-topics", {"user_id": job["user_id"], "event_id": job["event_id"]})
            done += 1
        except Exception:  # boundary: one bad job must not stop the others
            failed += 1
    return {"due": len(due), "done": done, "failed": failed}


async def rebuild_topic_statuses(db: AsyncClient) -> int:
    """Recompute every topic status from topic_evidence (DSH-T5). Deterministic, so it also heals drift."""
    res = await db.table("subjects").select("user_id").execute()
    users = sorted({str(r["user_id"]) for r in cast(list[dict[str, Any]], res.data)})
    topics = 0
    for user_id in users:  # a handful of accounts (PRD 1.6); one SQL call per user
        topics += cast(int, (await db.rpc("recompute_user_topic_statuses", {"p_user": user_id}).execute()).data or 0)
    return topics


@dataclass(frozen=True)
class InsightCandidate:
    user_id: str
    local_date: str


def local_date_for(now: datetime, timezone: str) -> str:
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    return now.astimezone(zone).date().isoformat()


async def insight_candidates(db: AsyncClient, now: datetime) -> list[InsightCandidate]:
    """Users with learning events newer than their latest Tutor Insight, three reads for all users."""
    since = (now - timedelta(days=INSIGHT_LOOKBACK_DAYS)).isoformat()
    events = cast(
        list[dict[str, Any]],
        (
            await db.table("learning_events")
            .select("user_id,occurred_at")
            .gte("occurred_at", since)
            .order("occurred_at", desc=True)
            .limit(1000)
            .execute()
        ).data,
    )
    newest: dict[str, datetime] = {}
    for e in events:
        newest.setdefault(str(e["user_id"]), datetime.fromisoformat(str(e["occurred_at"])))
    if not newest:
        return []
    ids = list(newest)
    insights = cast(
        list[dict[str, Any]],
        (await db.table("tutor_insights").select("user_id,created_at").in_("user_id", ids).execute()).data,
    )
    latest: dict[str, datetime] = {}
    for i in insights:
        stamp = datetime.fromisoformat(str(i["created_at"]))
        uid = str(i["user_id"])
        latest[uid] = max(stamp, latest.get(uid, stamp))
    profiles = cast(
        list[dict[str, Any]],
        (await db.table("profiles").select("user_id,timezone").in_("user_id", ids).execute()).data,
    )
    zones = {str(p["user_id"]): str(p["timezone"]) for p in profiles}
    return [
        InsightCandidate(uid, local_date_for(now, zones.get(uid, "UTC")))
        for uid, stamp in newest.items()
        if uid not in latest or stamp > latest[uid]
    ]


async def daily_insights(
    db: AsyncClient, cfg: Settings, ai: Gemini, now: datetime, budget_seconds: float
) -> dict[str, int]:
    """Run `insights-generate` for each candidate (Contract 5.3, SD5). The cron charges the insights allowance and the
    Gemini backstop before the step and refunds on failure or when nothing was generated; the step charges nothing
    and takes its own Gemini slot."""
    summary = {"candidates": 0, "generated": 0, "no_result": 0, "skipped_limit": 0, "failed": 0, "not_run": 0}
    if not has_step("insights-generate"):
        return summary
    candidates = await insight_candidates(db, now)
    summary["candidates"] = len(candidates)
    deadline = time.monotonic() + budget_seconds
    for c in candidates:
        if time.monotonic() > deadline:
            summary["not_run"] += 1
            continue
        items = [*limits.build_items(cfg, c.user_id, "insights", now), *limits.gemini_items(cfg, c.user_id, now)]
        try:
            await limits.charge(db, cfg, items, now)
        except AppError as exc:
            if exc.code != "limit_reached":
                raise
            summary["skipped_limit"] += 1
            continue
        try:
            result = await run_step(
                db, cfg, ai, "insights-generate", {"user_id": c.user_id, "local_date": c.local_date}
            )
        except Exception:  # boundary: refund and carry on with the next user
            await limits.refund(db, items)
            summary["failed"] += 1
            continue
        if result.get("generated"):
            summary["generated"] += 1
        else:
            await limits.refund(db, items)
            summary["no_result"] += 1
    return summary


async def usage_summary(db: AsyncClient, now: datetime) -> dict[str, int]:
    """Today's usage per activity, all users together and the global Gemini counter. Counts only, no user ids."""
    w = limits.windows(now)
    res = (
        await db.table("usage_quotas")
        .select("activity,window_key,used")
        .in_("window_key", [w["daily"], w["pacific"]])
        .execute()
    )
    totals: dict[str, int] = {}
    for r in cast(list[dict[str, Any]], res.data):
        key = f"{r['activity']}_{'global_pacific' if str(r['window_key']).startswith('p:') else 'daily'}"
        totals[key] = totals.get(key, 0) + int(r["used"])
    log.info("daily usage summary", extra={"usage": totals})
    return totals
