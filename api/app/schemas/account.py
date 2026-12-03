"""Profile, limits and account endpoints."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field

from .common import Wire


class Profile(Wire):
    first_name: str
    last_name: str
    timezone: str


class ProfileUpdate(Wire):
    first_name: str | None = Field(default=None, min_length=1, max_length=60)
    last_name: str | None = Field(default=None, min_length=1, max_length=60)
    timezone: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_+/-]{1,64}$")


class LimitWindow(Wire):
    limit: int
    used: int
    remaining: int
    resets_at: datetime


class ActivityLimits(Wire):
    daily: LimitWindow | None
    weekly: LimitWindow | None


class LimitsResponse(Wire):
    """Keys of `activities`: chat, quiz_gen, quiz_attempt, task_gen, run, submit, course_gen, insights."""

    activities: dict[str, ActivityLimits]


class DeleteAccountRequest(Wire):
    confirmation: str = Field(min_length=1, max_length=200)
