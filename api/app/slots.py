"""Global Gemini concurrency slot (Contract 5.1, TD 7.7): at most 3 simultaneous calls."""

import asyncio
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import cast

from supabase import AsyncClient

from app.errors import AppError, log

MAX_TOTAL = 3
TTL_SECONDS = 90
WAIT_SECONDS = 30.0
POLL_SECONDS = 0.5


@asynccontextmanager
async def gemini_slot(db: AsyncClient, user_id: str) -> AsyncIterator[None]:
    """Hold one Gemini slot for the duration of the block. "busy" is retried for up to 30 s, then 503 `ai_busy`."""
    deadline = time.monotonic() + WAIT_SECONDS
    while True:
        res = await db.rpc(
            "acquire_slot",
            {
                "p_resource": "gemini",
                "p_owner": user_id,
                "p_max_total": MAX_TOTAL,
                "p_max_per_owner": MAX_TOTAL,
                "p_ttl_seconds": TTL_SECONDS,
            },
        ).execute()
        if res.data not in ("busy", "owner_busy"):
            slot = cast(str, res.data)
            break
        if time.monotonic() >= deadline:
            raise AppError(503, "ai_busy", "AI is busy. Retry in a minute.")
        await asyncio.sleep(POLL_SECONDS)
    try:
        yield
    finally:
        try:
            await db.rpc("release_slot", {"p_resource": "gemini", "p_slot": slot}).execute()
        except Exception:  # the slot expires by itself after TTL_SECONDS; never mask the caller's outcome
            log.warning("gemini slot release failed")
