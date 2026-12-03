"""Standalone quiz and task views and quiz submission (Contract 4.1; PRD 6.5, 3.5). The views are built without
answer keys, hidden tests or solutions (QZ-4). Opening the active item counts as use and keeps it alive (EPH-4)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Header

from app.deps import Cfg, Db, User
from app.schemas.quiz import QuizResult, QuizView, SubmitQuizRequest
from app.schemas.sandbox import TaskView
from app.services import practice_sessions, practice_submit, practice_tasks

router = APIRouter()
IdempotencyKey = Annotated[str, Header(alias="Idempotency-Key")]


@router.get("/api/v1/quiz/active")
async def active_quiz(user: User, db: Db) -> QuizView:
    session = await practice_sessions.load_active(db, user.id, "quiz")
    await practice_sessions.touch(db, user.id, session.id)
    return practice_sessions.quiz_view(session)


@router.get("/api/v1/task/active")
async def active_task(user: User, db: Db) -> TaskView:
    task = await practice_tasks.load_active_task(db, user.id)
    await practice_sessions.touch(db, user.id, task.task_id)
    return practice_tasks.task_view(task, await practice_tasks.get_state(db, user.id, task))


@router.post("/api/v1/quiz/{quiz_id}/submit")
async def submit_quiz(
    quiz_id: str, body: SubmitQuizRequest, user: User, db: Db, cfg: Cfg, idempotency_key: IdempotencyKey
) -> QuizResult:
    return await practice_submit.submit_quiz(db, cfg, user.id, quiz_id, body, idempotency_key)
