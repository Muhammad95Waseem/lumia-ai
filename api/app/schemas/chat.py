"""Chat endpoints (PRD 6.3). Messages and sessions are READ by the browser through RLS."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import Field, field_validator

from .common import Difficulty, Language, Mode, ResourceCard, Wire


class ChatSession(Wire):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime


class RenameSessionRequest(Wire):
    title: str = Field(min_length=1, max_length=120)


class SendMessageRequest(Wire):
    client_message_id: UUID
    content: str = Field(min_length=1, max_length=4000)
    modes: list[Mode] = Field(default_factory=list)

    @field_validator("modes")
    @classmethod
    def _no_duplicates(cls, v: list[Mode]) -> list[Mode]:
        if len(set(v)) != len(v):
            raise ValueError("modes must not repeat")
        return v


class GenerateOptions(Wire):
    question_count: int | None = Field(default=None, ge=3, le=50)
    difficulty: Difficulty | None = None
    language: Language | None = None
    level: str | None = Field(default=None, max_length=60)
    goals: str | None = Field(default=None, max_length=500)


class GenerateRequest(Wire):
    """`course` is exclusive: it cannot be combined with `code` or `quiz` (422)."""

    client_message_id: UUID
    modes: list[Mode] = Field(min_length=1)
    topic: str = Field(min_length=1, max_length=300)
    options: GenerateOptions = Field(default_factory=GenerateOptions)


class GenerateResponse(Wire):
    """One entry per requested mode. A mode that failed has `error` set and no card."""

    cards: list[ResourceCard]
    errors: list[dict[str, Any]] = Field(default_factory=list)  # [{mode, code, message}]
