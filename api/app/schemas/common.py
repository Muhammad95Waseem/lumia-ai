"""Types shared by every endpoint (TD 5.1-5.5)."""

from __future__ import annotations

from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field

T = TypeVar("T")

Language = Literal["python", "cpp", "java"]
Mode = Literal["code", "quiz", "course"]
Difficulty = Literal["beginner", "intermediate", "advanced"]
ResourceKind = Literal["quiz", "task", "course"]
Verdict = Literal[
    "passed",
    "wrong_answer",
    "compilation_error",
    "runtime_error",
    "timeout",
    "memory_limit",
    "output_limit",
    "environment_error",
]
ErrorCode = Literal[
    "unauthenticated",
    "validation_error",
    "not_found",
    "limit_reached",
    "ai_busy",
    "ai_unavailable",
    "ai_invalid_output",
    "sandbox_busy",
    "sandbox_unavailable",
    "sandbox_error",
    "job_in_progress",
    "idempotency_conflict",
    "unsupported_language",
    "internal_error",
]


class Wire(BaseModel):
    """Base of every wire model: unknown fields are rejected, so a typo fails loudly."""

    model_config = ConfigDict(extra="forbid")


class ErrorBody(Wire):
    code: ErrorCode
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
    request_id: str | None = None


class ErrorEnvelope(Wire):
    error: ErrorBody


class Page(Wire, Generic[T]):
    items: list[T]
    next_cursor: str | None = None


class ResourceCard(Wire):
    """A generated item shown under a chat answer. href is "/quiz", "/sandbox" or "/courses/<id>"."""

    id: str
    kind: ResourceKind
    ref_id: str | None
    title: str
    summary: dict[str, Any]
    state: Literal["available", "expired", "replaced"]
    href: str


class ResourceRef(Wire):
    """What a generator returns to the chat endpoint (internal use, also public shape of summary)."""

    ref_id: str
    kind: ResourceKind
    title: str
    summary: dict[str, Any]


# ---- server-sent events (TD 5.5) -------------------------------------------------------------
class StatusEvent(Wire):
    stage: Literal["compiling", "running", "reviewing", "validating", "saving"]


class TokenEvent(Wire):
    text: str


class DoneEvent(Wire):
    message_id: str | None = None
    attempt_id: str | None = None
    resources: list[ResourceCard] = Field(default_factory=list)
    usage: dict[str, Any] = Field(default_factory=dict)


class ErrorEvent(Wire):
    code: ErrorCode
    message: str
