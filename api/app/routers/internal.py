"""Server-to-server routes: workflow steps and the daily cron. Not for the browser, absent from OpenAPI."""

import hmac
import time
from collections.abc import Awaitable
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, Header

from app.config import Settings, get_settings
from app.deps import Ai, Cfg, Db
from app.errors import AppError, log
from app.jobs import run_step
from app.steps import maintenance

router = APIRouter()
CRON_BUDGET_SECONDS = 240.0  # the function limit is 300 s (TD 2.3)


def _same(given: str | None, expected: str) -> bool:
    return bool(given) and hmac.compare_digest((given or "").encode(), expected.encode())


def require_internal(
    cfg: Annotated[Settings, Depends(get_settings)], x_internal_secret: Annotated[str | None, Header()] = None
) -> None:
    if not _same(x_internal_secret, cfg.internal_api_secret.get_secret_value()):
        raise AppError(401, "unauthenticated", "Not allowed.")


def require_cron(
    cfg: Annotated[Settings, Depends(get_settings)], authorization: Annotated[str | None, Header()] = None
) -> None:
    token = authorization.removeprefix("Bearer ") if authorization and authorization.startswith("Bearer ") else None
    if not _same(token, cfg.cron_secret.get_secret_value()):
        raise AppError(401, "unauthenticated", "Not allowed.")


@router.post("/api/internal/steps/{name}", include_in_schema=False, dependencies=[Depends(require_internal)])
async def run_workflow_step(
    name: str, db: Db, cfg: Cfg, ai: Ai, payload: Annotated[dict[str, Any], Body()]
) -> dict[str, Any]:
    return await run_step(db, cfg, ai, name, payload)


async def _task(name: str, work: Awaitable[Any], summary: dict[str, Any]) -> None:
    """One cron task must not stop the others: its failure is logged and named in the summary."""
    try:
        summary[name] = await work
    except Exception as exc:  # boundary of one maintenance task
        summary.setdefault("failed", []).append(name)
        log.error("cron task failed", extra={"task": name, "kind": type(exc).__name__})


@router.get("/api/internal/cron/daily", include_in_schema=False, dependencies=[Depends(require_cron)])
async def cron_daily(db: Db, cfg: Cfg, ai: Ai) -> dict[str, Any]:
    now, started = datetime.now(UTC), time.monotonic()
    summary: dict[str, Any] = {}
    await _task("keep_alive", maintenance.keep_alive(db), summary)
    await _task("purged", maintenance.purge(db), summary)
    await _task("sandbox_guard", maintenance.month_guard(db, now), summary)
    await _task("topic_matches", maintenance.redrive_topic_matches(db, cfg, ai, now), summary)
    await _task("topic_statuses_rebuilt", maintenance.rebuild_topic_statuses(db), summary)
    budget = max(CRON_BUDGET_SECONDS - (time.monotonic() - started), 0.0)
    await _task("insights", maintenance.daily_insights(db, cfg, ai, now, budget), summary)
    await _task("usage", maintenance.usage_summary(db, now), summary)
    summary["duration_ms"] = int((time.monotonic() - started) * 1000)
    return summary
