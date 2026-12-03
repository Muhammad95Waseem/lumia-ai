"""Standalone quiz endpoints (PRD 6.5). Course quizzes reuse the same view and result models."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field

from .common import Difficulty, Wire


class QuizOptionView(Wire):
    id: str  # "a", "b", "c" or "d"
    text: str


class QuizQuestionView(Wire):
    id: str
    prompt: str
    options: list[QuizOptionView]  # exactly 4; NO answer key, ever
    topic: str | None
    difficulty: Difficulty | None


class QuizView(Wire):
    id: str
    title: str
    questions: list[QuizQuestionView]
    started_at: datetime
    expires_at: datetime | None


class SubmitQuizRequest(Wire):
    answers: dict[str, str | None]  # question id -> option id, or null when unanswered
    started_at: datetime | None = None


class QuizResultItem(Wire):
    question_id: str
    selected: str | None
    correct: bool
    correct_option_id: str
    explanation: str


class QuizResult(Wire):
    attempt_id: str
    total: int
    correct: int
    incorrect: int
    unanswered: int
    percent: float = Field(ge=0, le=100)
    items: list[QuizResultItem]
    points_awarded: int
