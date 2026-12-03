"""Learning-event recording (Contract 5.2). Events are immutable and idempotent (BR-3)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from supabase import AsyncClient

from app.config import get_settings
from app.errors import log
from app.jobs import start_workflow

EventType = Literal["reading_completed", "quiz_submitted", "coding_submitted", "coding_first_pass"]


@dataclass(frozen=True)
class RecordedEvent:
    event_id: str
    created: bool
    points: int


def local_date_of(occurred_at: datetime, timezone: str) -> str:
    """The user's calendar date at event time (DAT-3); an unknown zone falls back to UTC."""
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo("UTC")
    return occurred_at.astimezone(zone).date().isoformat()


async def _timezone(db: AsyncClient, user_id: str) -> str:
    res = await db.table("profiles").select("timezone").eq("user_id", user_id).execute()
    rows = cast(list[dict[str, Any]], res.data)
    return str(rows[0]["timezone"]) if rows else "UTC"


async def record(
    db: AsyncClient,
    user_id: str,
    *,
    type: EventType,  # noqa: A002
    ref_key: str,
    idempotency_key: str,
    course_id: str | None = None,
    activity_id: str | None = None,
    payload: dict[str, Any] | None = None,
    occurred_at: datetime | None = None,
) -> RecordedEvent:
    when = (occurred_at or datetime.now(UTC)).astimezone(UTC)
    res = await db.rpc(
        "record_learning_event",
        {
            "p_user": user_id,
            "p_type": type,
            "p_course": course_id,
            "p_activity": activity_id,
            "p_ref_key": ref_key,
            "p_idempotency_key": idempotency_key,
            "p_local_date": local_date_of(when, await _timezone(db, user_id)),
            "p_occurred_at": when.isoformat(),
            "p_payload": payload or {},
        },
    ).execute()
    data = cast(dict[str, Any], res.data)
    recorded = RecordedEvent(event_id=str(data["event_id"]), created=bool(data["created"]), points=int(data["points"]))
    if recorded.created:
        await _start_topic_matching(user_id, recorded.event_id)
    return recorded


async def _start_topic_matching(user_id: str, event_id: str) -> None:
    """Best effort: the queued `topic_match_jobs` row stays queued if the Workflow cannot start, and the
    daily cron re-drives it (DSH-T4). The event is already stored, so a failure here never fails the request."""
    try:
        await start_workflow(get_settings(), "topic-matching", {"user_id": user_id, "event_id": event_id})
    except Exception:  # boundary: the event is recorded; matching is retried later
        log.warning("topic matching not started", extra={"event_id": event_id})
