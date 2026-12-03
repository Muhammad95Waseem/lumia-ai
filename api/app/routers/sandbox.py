"""Coding Sandbox endpoints (Contract 4.1; PRD 6.4). Thin: each handler authenticates, then calls a service that
authorises, validates, charges, acts, refunds on failure and records (TD 4.2). Standalone and course tasks use the
same routes; a course task's id is its activity id (Contract 5.5)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Header
from fastapi.responses import StreamingResponse

from app import limits
from app.deps import Ai, Cfg, Db, User
from app.schemas.sandbox import (
    Hint,
    HintRequest,
    ReviewRequest,
    RunRequest,
    RunResult,
    SolutionRequest,
    SolutionView,
    SubmitRequest,
    SubmitResult,
)
from app.services import practice_feedback, practice_submit
from app.sse import sse_response

router = APIRouter()
IdempotencyKey = Annotated[str, Header(alias="Idempotency-Key")]


@router.post("/api/v1/sandbox/run")
async def run(body: RunRequest, user: User, db: Db, cfg: Cfg) -> RunResult:
    return await practice_submit.run_task(db, cfg, user.id, body)


@router.post("/api/v1/sandbox/submit")
async def submit(body: SubmitRequest, user: User, db: Db, cfg: Cfg, idempotency_key: IdempotencyKey) -> SubmitResult:
    return await practice_submit.submit_task(db, cfg, user.id, body, idempotency_key)


@router.post("/api/v1/sandbox/review")
async def review(body: ReviewRequest, user: User, db: Db, cfg: Cfg, ai: Ai) -> StreamingResponse:
    """The AI review of a stored submission; also "Retry review". It never re-runs the code (SBX-8)."""
    prompt = await practice_feedback.prepare_review(db, user.id, body.attempt_id)  # 404 before any charge
    items = await limits.charge(db, cfg, limits.gemini_items(cfg, user.id, datetime.now(UTC)))
    return sse_response(practice_feedback.stream_review(db, ai, user.id, body.attempt_id, prompt, items))


@router.post("/api/v1/sandbox/hint")
async def hint(body: HintRequest, user: User, db: Db, cfg: Cfg, ai: Ai) -> Hint:
    return await practice_feedback.give_hint(db, cfg, ai, user.id, body)


@router.post("/api/v1/sandbox/solution")
async def solution(body: SolutionRequest, user: User, db: Db) -> SolutionView:
    return await practice_feedback.give_solution(db, user.id, body)
