"""Step ``insights-generate`` (payload {user_id, local_date}; returns {generated, insight_id}).

Called by the daily cron and by the manual refresh route through ``jobs.run_step``. It charges nothing (the caller
does, SD5), takes ``gemini_slot`` itself, is built from aggregated metrics, and keeps the previous insight when it fails.
"""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING, Any
from uuid import UUID

from app.errors import AppError
from app.jobs import step
from app.services import insights

if TYPE_CHECKING:
    from supabase import AsyncClient

    from app.config import Settings
    from app.gemini import Gemini


def _bad(field: str) -> AppError:
    return AppError(422, "validation_error", f"The step payload field '{field}' is missing or invalid.")


@step("insights-generate")
async def insights_generate(db: AsyncClient, cfg: Settings, ai: Gemini, payload: dict[str, Any]) -> dict[str, Any]:
    try:
        user_id = str(UUID(str(payload["user_id"])))
    except (KeyError, ValueError):
        raise _bad("user_id") from None
    try:
        local_date = date.fromisoformat(str(payload["local_date"]))
    except (KeyError, ValueError):
        raise _bad("local_date") from None
    return await insights.generate_for_user(db, ai, user_id, local_date)
