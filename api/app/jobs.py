"""Job rows and the step registry called by the internal endpoint and the cron (Contract 5.3, TD 4.10)."""

from collections.abc import Awaitable, Callable
from typing import Any, Literal, cast
from uuid import UUID

import httpx
from supabase import AsyncClient

from app.config import Settings
from app.errors import AppError, log
from app.gemini import Gemini

StepHandler = Callable[[AsyncClient, Settings, Gemini, dict[str, Any]], Awaitable[dict[str, Any]]]
JobKind = Literal["course_generation", "tutor_insight"]

_STEPS: dict[str, StepHandler] = {}
JOB_COLUMNS = "id,user_id,kind,status,attempts,input,progress,error_code,created_at,updated_at"
WORKFLOW_TIMEOUT_SECONDS = 10.0


def step(name: str) -> Callable[[StepHandler], StepHandler]:
    """Register a step handler. A duplicate name raises at import so two agents cannot silently collide."""

    def register(fn: StepHandler) -> StepHandler:
        if name in _STEPS:
            raise RuntimeError(f"step {name!r} is registered twice")
        _STEPS[name] = fn
        return fn

    return register


def has_step(name: str) -> bool:
    import app.steps  # noqa: F401  (importing the package registers every delivered step module)

    return name in _STEPS


async def create_job(db: AsyncClient, user_id: str, kind: JobKind, input: dict[str, Any]) -> str:  # noqa: A002
    res = await db.table("jobs").insert({"user_id": user_id, "kind": kind, "input": input}).execute()
    rows = cast(list[dict[str, Any]], res.data)
    return str(rows[0]["id"])


async def get_job(db: AsyncClient, user_id: str, job_id: str) -> dict[str, Any]:
    """The caller's job row, else 404 `not_found` (a foreign or malformed id looks the same)."""
    try:
        UUID(job_id)
    except ValueError:
        raise AppError(404, "not_found", "Job not found.") from None
    res = await db.table("jobs").select(JOB_COLUMNS).eq("id", job_id).eq("user_id", user_id).execute()
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise AppError(404, "not_found", "Job not found.")
    return rows[0]


async def update_progress(
    db: AsyncClient,
    job_id: str,
    *,
    status: str | None = None,
    progress: dict[str, Any] | None = None,
    error_code: str | None = None,
) -> None:
    """Update a job by id. Callers are server-side steps that already own the job id (no user input reaches it)."""
    changes: dict[str, Any] = {}
    if status is not None:
        changes["status"] = status
    if progress is not None:
        changes["progress"] = progress
    if error_code is not None:
        changes["error_code"] = error_code
    if changes:
        await db.table("jobs").update(changes).eq("id", job_id).execute()


async def run_step(db: AsyncClient, cfg: Settings, ai: Gemini, name: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Call a registered handler in-process (internal route and cron)."""
    if not has_step(name):
        raise AppError(404, "not_found", "Unknown step.")
    return await _STEPS[name](db, cfg, ai, payload)


async def start_workflow(cfg: Settings, name: str, payload: dict[str, Any]) -> None:
    """Ask lumia-web to start a Workflow run (`name` is the workflow, e.g. "topic-matching")."""
    url = f"{cfg.web_internal_url}/api/workflows/{name}"
    headers = {"x-workflow-secret": cfg.workflow_start_secret.get_secret_value()}
    try:
        async with httpx.AsyncClient(timeout=WORKFLOW_TIMEOUT_SECONDS) as client:
            response = await client.post(url, json=payload, headers=headers)
    except httpx.HTTPError:
        log.warning("workflow start failed", extra={"workflow": name})
        raise AppError(502, "internal_error", "Background work could not be started.") from None
    if response.status_code >= 300:
        log.warning("workflow start refused", extra={"workflow": name, "status": response.status_code})
        raise AppError(502, "internal_error", "Background work could not be started.")
