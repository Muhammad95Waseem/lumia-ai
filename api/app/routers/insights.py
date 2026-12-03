"""Tutor Insights endpoints (Contract 4.1). Logic lives in app/services/insights.py."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Response

from app.deps import Ai, Cfg, Db, User
from app.schemas.insights import InsightFeedbackRequest, RefreshInsightResponse
from app.services import insights

router = APIRouter()


@router.post("/api/v1/insights/refresh", response_model=RefreshInsightResponse)
async def refresh_insight(user: User, db: Db, cfg: Cfg, ai: Ai) -> RefreshInsightResponse:
    """Allowance `insights` plus the Gemini backstop, charged only when a model call will be made."""
    return await insights.refresh(db, cfg, ai, user.id)


@router.post("/api/v1/insights/{insight_id}/feedback", status_code=204)
async def insight_feedback(insight_id: UUID, body: InsightFeedbackRequest, user: User, db: Db) -> Response:
    await insights.set_feedback(db, user.id, str(insight_id), body.feedback)
    return Response(status_code=204)
