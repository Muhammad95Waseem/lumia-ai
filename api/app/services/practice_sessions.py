"""Ephemeral sessions of the Sandbox and the Quiz (PRD EPH-1..EPH-7): load, touch, expire, replace, key-free view.

A session payload holds answer keys, hidden tests and the reference solution. It is read only here and in
`practice_tasks.py`, and never leaves the server: views are built field by field, never from `**payload`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast
from uuid import UUID

from supabase import AsyncClient

from app.errors import AppError
from app.schemas.quiz import QuizOptionView, QuizQuestionView, QuizView

SESSION_TTL_SECONDS = 24 * 3600  # PRD EPH-4: 24 hours after the last activity
OPTION_IDS = "abcd"
Kind = Literal["quiz", "task"]

# Marker in a SQL exception message -> API error (the markers are raised by migration 0041).
_SQL_ERRORS: dict[str, tuple[int, str, str]] = {
    "session_not_active": (404, "not_found", "That item no longer exists."),
    "activity_not_found": (404, "not_found", "That item no longer exists."),
    "number_conflict": (409, "job_in_progress", "Your previous submission is still being saved."),
    "idempotency_key_used": (409, "idempotency_conflict", "That request key was already used for something else."),
    "hint_skip": (422, "validation_error", "Hints must be requested one level at a time."),
}


@dataclass(frozen=True)
class Session:
    id: str
    kind: Kind
    expires_at: datetime
    created_at: datetime
    payload: dict[str, Any] = field(repr=False)  # holds secrets: keep it out of every repr and log line
    last_activity_at: datetime | None = None  # before this request touched it: the time of the previous real use


def parse_time(value: object) -> datetime:
    """A timestamptz as the API returns it, always timezone-aware."""
    parsed = datetime.fromisoformat(str(value))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def is_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError:
        return False
    return True


def not_found(reason: Literal["replaced", "expired"] | None = None) -> AppError:
    """404 for an item that is missing or not the caller's. Only the caller's own replaced or expired item
    carries a reason; a foreign or unknown id looks exactly like a missing one (PRD EPH-1)."""
    return AppError(404, "not_found", "That item no longer exists.", **({"reason": reason} if reason else {}))


async def call_rpc(db: AsyncClient, name: str, params: dict[str, Any]) -> Any:
    """Call a database function and turn its error markers into API errors."""
    try:
        res = await db.rpc(name, params).execute()
    except Exception as exc:  # boundary: PostgREST errors carry the SQL exception message
        text = str(exc)
        for marker, (status, code, message) in _SQL_ERRORS.items():
            if marker in text:
                raise AppError(status, code, message) from None
        raise
    return res.data


def _session(row: dict[str, Any]) -> Session:
    last = row.get("last_activity_at")
    return Session(
        id=str(row["id"]),
        kind=cast(Kind, row["kind"]),
        expires_at=parse_time(row["expires_at"]),
        created_at=parse_time(row["created_at"]),
        payload=cast(dict[str, Any], row["payload"]),
        last_activity_at=parse_time(last) if last else None,
    )


_COLUMNS = "id,kind,status,payload,expires_at,created_at,last_activity_at"


async def _expire(db: AsyncClient, user_id: str, session_id: str) -> None:
    """Mark an overdue session expired and drop its payload now; the daily purge deletes the row (EPH-4)."""
    await (
        db.table("ephemeral_sessions")
        .update({"status": "expired", "payload": {}})
        .eq("id", session_id)
        .eq("user_id", user_id)
        .eq("status", "active")
        .execute()
    )


async def load_active(db: AsyncClient, user_id: str, kind: Kind) -> Session:
    """The caller's live session of this kind, or 404 (with reason `expired` if it just ran out)."""
    res = (
        await db.table("ephemeral_sessions")
        .select(_COLUMNS)
        .eq("user_id", user_id)
        .eq("kind", kind)
        .eq("status", "active")
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise not_found()
    if parse_time(rows[0]["expires_at"]) <= datetime.now(UTC):
        await _expire(db, user_id, str(rows[0]["id"]))
        raise not_found("expired")
    return _session(rows[0])


async def load_session(db: AsyncClient, user_id: str, session_id: str, kind: Kind) -> Session:
    """One of the caller's sessions by id. A replaced or expired one says why; a foreign one is a plain 404."""
    if not is_uuid(session_id):
        raise not_found()
    res = (
        await db.table("ephemeral_sessions")
        .select(_COLUMNS)
        .eq("id", session_id)
        .eq("user_id", user_id)
        .eq("kind", kind)
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise not_found()
    row = rows[0]
    if row["status"] == "replaced":
        raise not_found("replaced")
    if row["status"] == "expired":
        raise not_found("expired")
    if parse_time(row["expires_at"]) <= datetime.now(UTC):
        await _expire(db, user_id, session_id)
        raise not_found("expired")
    return _session(row)


async def touch(db: AsyncClient, user_id: str, session_id: str) -> None:
    """Every real use keeps the session alive for another 24 hours (PRD EPH-4)."""
    now = datetime.now(UTC)
    await (
        db.table("ephemeral_sessions")
        .update(
            {
                "last_activity_at": now.isoformat(),
                "expires_at": (now + timedelta(seconds=SESSION_TTL_SECONDS)).isoformat(),
            }
        )
        .eq("id", session_id)
        .eq("user_id", user_id)
        .eq("status", "active")
        .execute()
    )


async def replace_session(db: AsyncClient, user_id: str, kind: Kind, payload: dict[str, Any]) -> str:
    """Make `payload` the caller's one active session of this kind; the old one is replaced atomically (EPH-2)."""
    data = await call_rpc(
        db,
        "replace_ephemeral_session",
        {"p_user": user_id, "p_kind": kind, "p_payload": payload, "p_ttl_seconds": SESSION_TTL_SECONDS},
    )
    return str(data)


def quiz_view(session: Session) -> QuizView:
    """The quiz as the browser may see it: questions and options only, built field by field (QZ-4)."""
    p = session.payload
    questions = [
        QuizQuestionView(
            id=str(q["id"]),
            prompt=str(q["prompt"]),
            options=[QuizOptionView(id=OPTION_IDS[i], text=str(text)) for i, text in enumerate(q["options"])],
            topic=q.get("topic"),
            difficulty=q.get("difficulty"),
        )
        for q in p["questions"]
    ]
    return QuizView(
        id=session.id,
        title=str(p["title"]),
        questions=questions,
        started_at=parse_time(p["started_at"]),
        expires_at=session.expires_at,
    )
