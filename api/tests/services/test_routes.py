"""The HTTP surface of Agent 3 matches Contract 4.1 exactly (paths, methods, status codes, response models), the
mutating activity endpoints require an Idempotency-Key, and no route lets a caller name a user id."""

from __future__ import annotations

from typing import Any

from fastapi.routing import APIRoute

from app.routers import chat, courses, insights
from app.schemas.chat import ChatSession, GenerateResponse
from app.schemas.courses import ActivityView, CourseProgress, GenerateCourseResponse, JobStatus
from app.schemas.insights import RefreshInsightResponse
from app.schemas.quiz import QuizResult

S = "/api/v1/chat/sessions/{session_id}"
C = "/api/v1/courses/{course_id}"
EXPECTED: dict[tuple[str, str], tuple[int, Any]] = {
    ("POST", "/api/v1/chat/sessions"): (201, ChatSession),
    ("PATCH", S): (200, ChatSession),
    ("DELETE", S): (204, None),
    ("POST", f"{S}/messages"): (200, None),  # an SSE stream, no response model
    ("POST", f"{S}/generate"): (200, GenerateResponse),
    ("POST", "/api/v1/courses/generate"): (202, GenerateCourseResponse),
    ("GET", "/api/v1/jobs/{job_id}"): (200, JobStatus),
    ("POST", f"{C}/activities/{{activity_id}}/open"): (200, ActivityView),
    ("POST", f"{C}/activities/{{activity_id}}/complete"): (200, CourseProgress),
    ("POST", f"{C}/quiz/{{activity_id}}/submit"): (200, QuizResult),
    ("PUT", f"{C}/activities/{{activity_id}}/draft"): (204, None),
    ("DELETE", C): (204, None),
    ("POST", "/api/v1/insights/refresh"): (200, RefreshInsightResponse),
    ("POST", "/api/v1/insights/{insight_id}/feedback"): (204, None),
}


def all_routes() -> dict[tuple[str, str], APIRoute]:
    found: dict[tuple[str, str], APIRoute] = {}
    for router in (chat.router, courses.router, insights.router):
        for r in router.routes:
            assert isinstance(r, APIRoute)
            for method in r.methods:
                found[(method, r.path)] = r
    return found


def test_the_routes_are_exactly_the_contract() -> None:
    found = all_routes()
    assert set(found) == set(EXPECTED)
    for key, (status, model) in EXPECTED.items():
        route = found[key]
        assert (route.status_code or 200) == status, key
        assert route.response_model is model, key


def test_completing_and_submitting_require_an_idempotency_key() -> None:
    found = all_routes()
    for key in (("POST", f"{C}/activities/{{activity_id}}/complete"), ("POST", f"{C}/quiz/{{activity_id}}/submit")):
        headers = {p.alias for p in found[key].dependant.header_params}
        assert "Idempotency-Key" in headers, key


def test_no_route_takes_a_user_id_from_the_caller() -> None:
    for key, route in all_routes().items():
        names = {
            p.name
            for p in (*route.dependant.path_params, *route.dependant.query_params, *route.dependant.header_params)
        }
        assert not {"user_id", "owner", "owner_id"} & names, key
        for body in route.dependant.body_params:
            assert "user_id" not in getattr(body.field_info.annotation, "model_fields", {}), key
