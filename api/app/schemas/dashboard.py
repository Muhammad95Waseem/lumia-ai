"""Dashboard writes (subjects, topics, reminders). Reads happen in the browser through RLS."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import Field, model_validator

from .common import Wire

TopicStatus = Literal["not_started", "learning", "understood"]
ReminderType = Literal["assignment", "quiz", "exam"]


class TopicView(Wire):
    id: str
    subject_id: str
    name: str
    status: TopicStatus


class SubjectView(Wire):
    id: str
    name: str
    created_at: datetime
    updated_at: datetime
    topics: list[TopicView]


class SubjectCreate(Wire):
    name: str = Field(min_length=1, max_length=100)
    topics: list[str] = Field(default_factory=list, max_length=30)


class SubjectUpdate(Wire):
    name: str = Field(min_length=1, max_length=100)


class TopicCreate(Wire):
    name: str = Field(min_length=1, max_length=100)


class TopicUpdate(Wire):
    name: str = Field(min_length=1, max_length=100)


class ReminderView(Wire):
    id: str
    type: ReminderType
    title: str
    assigned_date: date
    deadline: date
    subject_id: str | None
    completed: bool
    created_at: datetime
    updated_at: datetime


class ReminderCreate(Wire):
    type: ReminderType
    title: str = Field(min_length=1, max_length=120)
    assigned_date: date
    deadline: date
    subject_id: str | None = None

    @model_validator(mode="after")
    def _deadline_not_before_assigned(self) -> ReminderCreate:
        if self.deadline < self.assigned_date:
            raise ValueError("deadline must not be earlier than the assigned date")
        return self


class ReminderUpdate(Wire):
    type: ReminderType | None = None
    title: str | None = Field(default=None, min_length=1, max_length=120)
    assigned_date: date | None = None
    deadline: date | None = None
    subject_id: str | None = None
    completed: bool | None = None
