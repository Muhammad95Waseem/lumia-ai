"""Hints, the full solution and the AI review (PRD SBX-8, SBX-21..25, AI-2, AI-5).

Review and hints are grounded on the stored, immutable snapshot of the latest submission, never on editor text. Their
prompts are built from `ReviewInput` and `HintInput`, which have no field for the reference solution, hidden tests
or answer keys. A hint that would reveal the reference solution is refused (SBX-21).
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

from google.genai import types
from supabase import AsyncClient

from app import limits
from app.ai_schemas.task import GenHint
from app.config import Settings
from app.errors import AppError
from app.gemini import Gemini
from app.prompts.task import (
    HINT_SYSTEM,
    REVIEW_SYSTEM,
    HintInput,
    ReviewInput,
    build_hint_prompt,
    build_review_prompt,
)
from app.schemas.common import DoneEvent, ErrorEvent, StatusEvent, TokenEvent
from app.schemas.sandbox import Hint, HintRequest, SolutionRequest, SolutionView, SubmitResult
from app.services.practice_sessions import call_rpc, is_uuid, not_found, touch
from app.services.practice_tasks import LoadedTask, get_state, load_task
from app.slots import gemini_slot
from app.sse import sse

HINT_TOKENS = 512
REVIEW_TOKENS = 1024
MAX_HINT_LEVEL = 4
LEAK_RATIO = 0.8  # share of the reference solution's lines a hint may contain before it counts as the solution
MIN_LEAK_LINE = 8  # shorter lines (a closing brace, `return x`) say nothing about the solution
MIN_WHOLE_MATCH = 20  # a reference shorter than this, ignoring spaces, is not compared as a whole
SOLUTION_NOTE = (
    "This is one correct reference solution. Compare its approach with yours: look at how it reads the input, "
    "which data structure it uses, and how it handles the edge cases named in the statement."
)


def reveals_solution(text: str, reference: str) -> bool:
    """True when `text` contains the reference solution as a whole, or most of its substantial lines."""
    flat_reference = "".join(reference.split())
    if len(flat_reference) >= MIN_WHOLE_MATCH and flat_reference in "".join(text.split()):
        return True
    lines = {ln.strip() for ln in reference.splitlines() if len(ln.strip()) >= MIN_LEAK_LINE}
    return len(lines) >= 3 and sum(1 for ln in lines if ln in text) / len(lines) >= LEAK_RATIO


@dataclass(frozen=True)
class Snapshot:
    number: int
    language: str
    source: str
    verdict: str


async def _latest_snapshot(db: AsyncClient, user_id: str, task: LoadedTask) -> Snapshot | None:
    key = {"session_id": task.session_id} if task.session_id else {"activity_id": cast(str, task.activity_id)}
    query: Any = db.table("code_submissions").select("number,language,source,result").eq("user_id", user_id)
    for column, value in key.items():
        query = query.eq(column, value)
    rows = cast(list[dict[str, Any]], (await query.order("number", desc=True).limit(1).execute()).data)
    if not rows:
        return None
    r = rows[0]
    return Snapshot(int(r["number"]), str(r["language"]), str(r["source"]), str(r["result"].get("verdict")))


def _task_keys(task: LoadedTask) -> dict[str, Any]:
    return {"p_session": task.session_id, "p_activity": task.activity_id}


# ---- hints -----------------------------------------------------------------------------------------------
async def _hint_text(db: AsyncClient, ai: Gemini, user_id: str, task: LoadedTask, level: int) -> str:
    snapshot = await _latest_snapshot(db, user_id, task)
    hint = HintInput(
        level=level,
        statement_md=task.statement_md,
        language=snapshot.language if snapshot else task.language,
        source=snapshot.source if snapshot else None,
        submission_number=snapshot.number if snapshot else None,
        verdict=snapshot.verdict if snapshot else None,
    )
    async with gemini_slot(db, user_id):
        out = await ai.generate_json(
            GenHint, system=HINT_SYSTEM, prompt=build_hint_prompt(hint), max_output_tokens=HINT_TOKENS
        )
    if reveals_solution(out.text, task.reference_solution):
        raise AppError(502, "ai_invalid_output", "Could not produce a safe hint. Please try again.")
    return out.text


async def give_hint(db: AsyncClient, cfg: Settings, ai: Gemini, user_id: str, body: HintRequest) -> Hint:
    """One level at a time (SBX-21). No allowance, but the Gemini backstop is charged and refunded on failure."""
    task = await load_task(db, user_id, body.task_id)
    state = await get_state(db, user_id, task)
    if body.level > state.hint_level + 1:
        field = {"field": "level", "message": "Request hints one level at a time."}
        raise AppError(422, "validation_error", "The request is not valid.", fields=[field])
    items = await limits.charge(db, cfg, limits.gemini_items(cfg, user_id, datetime.now(UTC)))
    try:
        text = await _hint_text(db, ai, user_id, task, body.level)
        params = {"p_user": user_id, **_task_keys(task), "p_level": body.level}
        reached = int(await call_rpc(db, "advance_hint_level", params))
    except Exception:  # boundary: no usable hint means the backstop charge goes back
        await limits.refund(db, items)
        raise
    if task.session_id:
        await touch(db, user_id, task.session_id)
    return Hint(level=body.level, text=text, next_level=reached + 1 if reached < MAX_HINT_LEVEL else None)


# ---- solution --------------------------------------------------------------------------------------------
async def give_solution(db: AsyncClient, user_id: str, body: SolutionRequest) -> SolutionView:
    """The reference solution, only after an explicit confirmation; the task is then marked "Solution viewed"."""
    task = await load_task(db, user_id, body.task_id)
    if not body.confirm:
        field = {"field": "confirm", "message": "Confirm that you want to see the full solution."}
        raise AppError(422, "validation_error", "The request is not valid.", fields=[field])
    await call_rpc(db, "mark_solution_viewed", {"p_user": user_id, **_task_keys(task)})
    if task.session_id:
        await touch(db, user_id, task.session_id)
    return SolutionView(language=task.language, code=task.reference_solution, explanation=SOLUTION_NOTE)


# ---- review ----------------------------------------------------------------------------------------------
async def prepare_review(db: AsyncClient, user_id: str, attempt_id: str) -> str:
    """The review prompt for one stored submission. 404 for a foreign attempt or a task that has gone (EPH-1)."""
    if not is_uuid(attempt_id):
        raise not_found()
    res = (
        await db.table("code_submissions")
        .select("session_id,activity_id,number,language,source,result")
        .eq("id", attempt_id)
        .eq("user_id", user_id)
        .execute()
    )
    rows = cast(list[dict[str, Any]], res.data)
    if not rows:
        raise not_found()
    row = rows[0]
    task = await load_task(db, user_id, str(row["session_id"] or row["activity_id"]))  # 404 if replaced or expired
    result = SubmitResult.model_validate(row["result"])
    review = ReviewInput(
        statement_md=task.statement_md,
        language=str(row["language"]),
        source=str(row["source"]),  # the stored snapshot (SBX-7)
        submission_number=int(row["number"]),
        verdict=result.verdict,
        passed=result.passed,
        total=result.total,
        visible_verdicts=[t.verdict for t in result.tests if t.visible],
        hidden_failed=sum(1 for t in result.tests if not t.visible and t.verdict != "passed"),
        compile_error=result.compile_error,
    )
    return build_review_prompt(review)


async def stream_review(
    db: AsyncClient, ai: Gemini, user_id: str, attempt_id: str, prompt: str, items: list[limits.Item]
) -> AsyncIterator[str]:
    """SSE of the review (SBX-8). A failure ends with an `error` event and refunds the backstop; the stored
    submission and its results are untouched, so the client offers Retry review."""
    produced = False
    try:
        yield sse("status", StatusEvent(stage="reviewing").model_dump())
        contents = [types.Content(role="user", parts=[types.Part(text=prompt)])]
        async with gemini_slot(db, user_id):
            async for text in ai.stream_text(system=REVIEW_SYSTEM, contents=contents, max_output_tokens=REVIEW_TOKENS):
                produced = True
                yield sse("token", TokenEvent(text=text).model_dump())
        if not produced:
            raise AppError(502, "ai_invalid_output", "The AI returned an unusable answer. Please retry.")
        yield sse("done", DoneEvent(attempt_id=attempt_id).model_dump())
    except AppError as exc:
        await limits.refund(db, items)
        yield sse("error", ErrorEvent.model_validate({"code": exc.code, "message": exc.message}).model_dump())
