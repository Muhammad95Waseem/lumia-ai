"""Course endpoints and the job poll (Contract 4.1). Logic lives in app/services/courses.py; the library, outline,
progress and reading text are read by the browser through RLS."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Response

from app.deps import Cfg, Db, User
from app.schemas.courses import (
    ActivityView,
    CompleteActivityRequest,
    CourseProgress,
    GenerateCourseRequest,
    GenerateCourseResponse,
    JobStatus,
    SaveDraftRequest,
    SubmitCourseQuizRequest,
)
from app.schemas.quiz import QuizResult
from app.services import courses

router = APIRouter()
IdempotencyKey = Annotated[UUID, Header(alias="Idempotency-Key")]


@router.post("/api/v1/courses/generate", response_model=GenerateCourseResponse, status_code=202)
async def generate_course(body: GenerateCourseRequest, user: User, db: Db, cfg: Cfg) -> GenerateCourseResponse:
    """Charges `course_gen` and the Gemini backstop, then starts the staged generation. Poll GET /v1/jobs/{id}."""
    return await courses.generate_course(db, cfg, user.id, body)


@router.get("/api/v1/jobs/{job_id}", response_model=JobStatus)
async def get_job(job_id: UUID, user: User, db: Db) -> JobStatus:
    return await courses.get_job_status(db, user.id, str(job_id))


@router.post("/api/v1/courses/{course_id}/activities/{activity_id}/open", response_model=ActivityView)
async def open_activity(course_id: UUID, activity_id: UUID, user: User, db: Db) -> ActivityView:
    """Gating is checked here: a locked activity is 422 `validation_error` with details.reason `activity_locked`."""
    return await courses.open_activity(db, user.id, str(course_id), str(activity_id))


@router.post("/api/v1/courses/{course_id}/activities/{activity_id}/complete", response_model=CourseProgress)
async def complete_activity(
    course_id: UUID,
    activity_id: UUID,
    body: CompleteActivityRequest,
    user: User,
    db: Db,
    idempotency_key: IdempotencyKey,
) -> CourseProgress:
    return await courses.complete_activity(
        db, user.id, str(course_id), str(activity_id), body.attempt_id, idempotency_key
    )


@router.post("/api/v1/courses/{course_id}/quiz/{activity_id}/submit", response_model=QuizResult)
async def submit_quiz(
    course_id: UUID,
    activity_id: UUID,
    body: SubmitCourseQuizRequest,
    user: User,
    db: Db,
    cfg: Cfg,
    idempotency_key: IdempotencyKey,
) -> QuizResult:
    return await courses.submit_quiz(db, cfg, user.id, str(course_id), str(activity_id), body, idempotency_key)


@router.put("/api/v1/courses/{course_id}/activities/{activity_id}/draft", status_code=204)
async def save_draft(course_id: UUID, activity_id: UUID, body: SaveDraftRequest, user: User, db: Db) -> Response:
    await courses.save_draft(db, user.id, str(course_id), str(activity_id), body)
    return Response(status_code=204)


@router.delete("/api/v1/courses/{course_id}", status_code=204)
async def delete_course(course_id: UUID, user: User, db: Db) -> Response:
    await courses.delete_course(db, user.id, str(course_id))
    return Response(status_code=204)
