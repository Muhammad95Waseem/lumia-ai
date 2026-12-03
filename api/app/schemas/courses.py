"""Course endpoints (PRD 6.6). Library, outline, progress and reading text are READ through RLS."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from .common import Wire
from .quiz import QuizView
from .sandbox import TaskView


class GenerateCourseRequest(Wire):
    topic: str = Field(min_length=1, max_length=300)
    level: str | None = Field(default=None, max_length=60)
    goals: str | None = Field(default=None, max_length=500)


class GenerateCourseResponse(Wire):
    job_id: str
    course_id: str | None
    reused: bool


class JobProgress(Wire):
    stage: Literal["queued", "outline", "modules", "activities", "finishing"] | None = None
    step: int = 0
    total_steps: int = 0
    message: str | None = None


class JobStatus(Wire):
    id: str
    kind: Literal["course_generation", "tutor_insight"]
    status: Literal["queued", "running", "done", "failed", "dead"]
    progress: JobProgress
    error_code: str | None
    course_id: str | None


ActivityType = Literal["reading", "coding", "quiz"]


class ReadingContent(Wire):
    markdown: str
    scroll_position: float | None = None


class ActivityView(Wire):
    """Returned by `open` after the gating rule has been checked (locked -> 409 not_found-style error)."""

    id: str
    course_id: str
    type: ActivityType
    title: str
    required: bool
    completed: bool
    reading: ReadingContent | None
    coding: TaskView | None  # TaskView.source == "course"
    quiz: QuizView | None
    draft: str | None  # saved code draft for coding activities


class CompleteActivityRequest(Wire):
    attempt_id: str | None = None  # required for coding and quiz activities, null for readings


class SubmitCourseQuizRequest(Wire):
    answers: dict[str, str | None]
    started_at: datetime | None = None


class SaveDraftRequest(Wire):
    content: str = Field(max_length=100_000)


class CourseProgress(Wire):
    course_id: str
    status: Literal["not_started", "in_progress", "completed"]
    percent: int = Field(ge=0, le=100)
    completed_required: int
    required_total: int
    current_activity_id: str | None
    next_activity_id: str | None
    completed_activity_ids: list[str]
