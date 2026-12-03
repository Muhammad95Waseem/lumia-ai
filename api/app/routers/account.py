"""Profile, learning-profile reset, allowance read-out and account deletion (PRD 5.6, 6.2, 3.6)."""

import asyncio
from datetime import UTC, datetime
from typing import Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Response

from app import limits
from app.auth import Session, require_recent_sign_in
from app.deps import Db, User
from app.errors import AppError, log
from app.schemas.account import DeleteAccountRequest, LimitsResponse, Profile, ProfileUpdate

router = APIRouter()

DELETE_WORD = "DELETE"
# Owner tables checked after deletion (NAV-D3 verification); the last two are keyed by `owner`, not `user_id`.
VERIFY_TABLES = (
    "profiles", "learning_profiles", "subjects", "reminders", "chat_sessions", "courses", "learning_events",
    "jobs", "topic_match_jobs", "ephemeral_sessions",
)  # fmt: skip
VERIFY_OWNER_TABLES = ("usage_quotas", "job_slots")


def _invalid(field: str, message: str) -> AppError:
    return AppError(422, "validation_error", "The request is not valid.", fields=[{"field": field, "message": message}])


@router.get("/api/v1/limits")
async def get_limits(user: User, db: Db) -> LimitsResponse:
    return await limits.usage(db, user.id)


@router.patch("/api/v1/profile")
async def update_profile(body: ProfileUpdate, user: User, db: Db) -> Profile:
    changes: dict[str, str] = {}
    for field in ("first_name", "last_name"):
        value = getattr(body, field)
        if value is not None:
            if not value.strip():
                raise _invalid(field, "Must not be empty.")
            changes[field] = value.strip()
    if body.timezone is not None:
        try:
            ZoneInfo(body.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise _invalid("timezone", "Unknown time zone.") from None
        changes["timezone"] = body.timezone
    if not changes:
        raise _invalid("body", "Nothing to update.")
    res = await db.table("profiles").update(changes).eq("user_id", user.id).execute()
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise AppError(404, "not_found", "Profile not found.")
    return Profile(first_name=rows[0]["first_name"], last_name=rows[0]["last_name"], timezone=rows[0]["timezone"])


@router.post("/api/v1/profile/learning/reset", status_code=204, response_class=Response)
async def reset_learning_profile(user: User, db: Db) -> None:
    """Clear what Lumia remembers (CHAT-29). Chats and courses stay."""
    await (
        db.table("learning_profiles")
        .upsert(
            {
                "user_id": user.id,
                "style_prefs": {},
                "goals": [],
                "subject_levels": {},
                "struggle_topics": [],
                "updated_at": datetime.now(UTC).isoformat(),
            },
            on_conflict="user_id",
        )
        .execute()
    )
    # The rolling chat summaries are part of what Lumia remembers, so they are cleared with the profile (CHAT-29).
    await db.rpc("reset_chat_summaries", {"p_user": user.id}).execute()


async def _remaining(db: Db, user_id: str) -> list[str]:
    """Tables that still hold a row of the user (an empty list means nothing remains)."""

    async def has_row(table: str, column: str) -> str | None:
        res = await db.table(table).select(column).eq(column, user_id).limit(1).execute()
        return table if res.data else None

    found = await asyncio.gather(
        *[has_row(t, "user_id") for t in VERIFY_TABLES], *[has_row(t, "owner") for t in VERIFY_OWNER_TABLES]
    )
    return [t for t in found if t]


@router.delete("/api/v1/account", status_code=204, response_class=Response)
async def delete_account(body: DeleteAccountRequest, session: Session, db: Db) -> None:
    """Revoke sessions, purge, delete the Auth user, verify nothing remains (NAV-D3). Failure is reported honestly."""
    if body.confirmation.strip() != DELETE_WORD:
        raise _invalid("confirmation", f"Type {DELETE_WORD} to confirm.")
    require_recent_sign_in(session)
    user_id, stage = session.user_id, "revoke_sessions"
    failure = AppError(500, "internal_error", "Your account could not be deleted. Please try again.")
    try:
        await db.auth.admin.sign_out(session.token)
        stage = "purge_user_data"
        await db.rpc("purge_user_data", {"p_user": user_id}).execute()
        stage = "delete_auth_user"
        await db.auth.admin.delete_user(user_id)
        stage = "verify"
        left = await _remaining(db, user_id)
    except Exception:  # boundary: provider and database errors become one honest, PII-free failure
        log.error("account deletion failed", extra={"stage": stage})
        raise failure from None
    if left:
        log.error("account deletion left data", extra={"stage": stage, "tables": ",".join(left)})
        raise failure
