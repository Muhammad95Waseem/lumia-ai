"""Allowance defaults, window keys, atomic charge and refund (TD 4.2, 14.2).

This is the only module besides `Settings` that reads environment variables: the `LIMIT_*` names are an open family.
"""

import os
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo

from supabase import AsyncClient

from app.config import Settings
from app.errors import AppError
from app.schemas.account import ActivityLimits, LimitsResponse, LimitWindow

# activity: (per day, per week). Defaults from Architecture Section 17.6; LIMIT_<ACTIVITY>_<DAILY|WEEKLY> overrides one.
DEFAULTS: dict[str, tuple[int, int]] = {
    "chat": (60, 300),
    "quiz_gen": (5, 20),
    "quiz_attempt": (30, 150),
    "task_gen": (6, 20),
    "run": (60, 200),
    "submit": (25, 80),
    "course_gen": (2, 5),
    "insights": (3, 15),
}
Item = dict[str, Any]
PER_MINUTE = {"run": 10, "submit": 6}  # LIMIT_RUN_MINUTE / LIMIT_SUBMIT_MINUTE override
PACIFIC = ZoneInfo("America/Los_Angeles")


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ValueError(f"{name} must be an integer") from None
    if value < 0:
        raise ValueError(f"{name} must not be negative")
    return value


def limit(activity: str, window: str) -> int:
    daily, weekly = DEFAULTS[activity]
    return _env_int(f"LIMIT_{activity.upper()}_{window.upper()}", daily if window == "daily" else weekly)


def minute_limit(activity: str) -> int:
    return _env_int(f"LIMIT_{activity.upper()}_MINUTE", PER_MINUTE[activity])


def validate_env() -> None:
    """Called at start-up so a malformed LIMIT_* variable stops the process, naming the variable."""
    for activity in DEFAULTS:
        limit(activity, "daily")
        limit(activity, "weekly")
    for activity in PER_MINUTE:
        minute_limit(activity)


def windows(now: datetime) -> dict[str, str]:
    now = now.astimezone(UTC)
    iso = now.isocalendar()
    return {
        "daily": f"d:{now:%Y-%m-%d}",
        "weekly": f"w:{iso.year}-W{iso.week:02d}",
        "minute": f"m:{now:%Y-%m-%dT%H:%M}",
        "pacific": f"p:{now.astimezone(PACIFIC):%Y-%m-%d}",
    }


def reset_at(window_key: str, now: datetime) -> datetime:
    now = now.astimezone(UTC)
    kind = window_key[0]
    if kind == "d":
        return (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    if kind == "w":
        days = 7 - now.weekday()
        return (now + timedelta(days=days)).replace(hour=0, minute=0, second=0, microsecond=0)
    if kind == "m":
        return (now + timedelta(minutes=1)).replace(second=0, microsecond=0)
    local = now.astimezone(PACIFIC)
    return (local + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)


def build_items(settings: Settings, user_id: str, activity: str, now: datetime, n: int = 1) -> list[Item]:
    w = windows(now)
    items = [
        {"owner": user_id, "window": w["daily"], "activity": activity, "limit": limit(activity, "daily"), "n": n},
        {"owner": user_id, "window": w["weekly"], "activity": activity, "limit": limit(activity, "weekly"), "n": n},
    ]
    if activity in PER_MINUTE:
        items.append(
            {"owner": user_id, "window": w["minute"], "activity": activity, "limit": minute_limit(activity), "n": n}
        )
    return items


def gemini_items(settings: Settings, user_id: str, now: datetime, n: int = 1) -> list[Item]:
    ceiling = settings.gemini_daily_ceiling
    w = windows(now)
    return [
        {"owner": user_id, "window": w["daily"], "activity": "gemini", "limit": int(0.4 * ceiling), "n": n},
        {"owner": "global", "window": w["pacific"], "activity": "gemini", "limit": int(0.8 * ceiling), "n": n},
    ]


async def charge(db: AsyncClient, settings: Settings, items: list[Item], now: datetime | None = None) -> list[Item]:
    """Count the items atomically. Raises 429 with the reset time when any counter is full.
    Returns the items so the caller can refund them if no usable result is produced."""
    now = now or datetime.now(UTC)
    res = await db.rpc("consume_quotas", {"p_items": items}).execute()
    failed = cast(str | None, res.data)
    if failed:
        activity, window = failed.split(":", 1)
        scope = "global" if window.startswith("p:") else "user"
        msg = (
            "Lumia AI is at capacity right now. Try again later."
            if scope == "global"
            else "You have reached your limit for this."
        )
        raise AppError(
            429, "limit_reached", msg, activity=activity, scope=scope, resets_at=reset_at(window, now).isoformat()
        )
    return items


async def refund(db: AsyncClient, items: list[Item]) -> None:
    for it in items:
        await db.rpc(
            "refund_quota",
            {"p_owner": it["owner"], "p_window": it["window"], "p_activity": it["activity"], "p_n": it["n"]},
        ).execute()


async def usage(db: AsyncClient, user_id: str, now: datetime | None = None) -> LimitsResponse:
    """The caller's remaining allowances for every activity (GET /v1/limits). One read, no charge."""
    now = now or datetime.now(UTC)
    w = windows(now)
    res = (
        await db.table("usage_quotas")
        .select("activity,window_key,used")
        .eq("owner", user_id)
        .in_("window_key", [w["daily"], w["weekly"]])
        .execute()
    )
    used = {(r["activity"], r["window_key"]): int(r["used"]) for r in cast(list[dict[str, Any]], res.data)}

    def window(activity: str, kind: str) -> LimitWindow:
        cap = limit(activity, kind)
        spent = min(used.get((activity, w[kind]), 0), cap)
        return LimitWindow(limit=cap, used=spent, remaining=cap - spent, resets_at=reset_at(w[kind], now))

    return LimitsResponse(
        activities={a: ActivityLimits(daily=window(a, "daily"), weekly=window(a, "weekly")) for a in DEFAULTS}
    )
