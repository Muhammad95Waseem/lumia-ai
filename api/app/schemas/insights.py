"""Tutor Insights (PRD ANL-T)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from .common import Wire


class TutorInsight(Wire):
    id: str
    local_date: date
    text: str
    action: str | None
    evidence_ref: dict[str, Any] | None
    feedback: Literal["helpful", "not_helpful"] | None
    created_at: datetime


class RefreshInsightResponse(Wire):
    insight: TutorInsight | None
    reason: Literal["generated", "no_new_evidence", "insufficient_evidence"]


class InsightFeedbackRequest(Wire):
    feedback: Literal["helpful", "not_helpful"]
