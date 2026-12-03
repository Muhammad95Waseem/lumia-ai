from typing import Any

import pytest
from fastapi.testclient import TestClient

from app import jobs
from app.main import app
from tests.conftest import FakeDB

INTERNAL = {"x-internal-secret": "i" * 32}
CRON = {"Authorization": "Bearer " + "c" * 32}


@pytest.fixture(autouse=True)
def _registry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(jobs, "_STEPS", dict(jobs._STEPS))  # noqa: SLF001

    @jobs.step("echo-internal")
    async def echo(db: Any, cfg: Any, ai: Any, payload: dict[str, Any]) -> dict[str, Any]:
        return {"echo": payload}


@pytest.mark.parametrize("headers", [{}, {"x-internal-secret": "wrong"}, {"x-internal-secret": "i" * 31}])
def test_step_route_rejects_a_missing_or_wrong_secret(client: TestClient, headers: dict[str, str]) -> None:
    r = client.post("/api/internal/steps/echo-internal", json={}, headers=headers)
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthenticated"


def test_secret_comparison_handles_non_ascii_without_raising() -> None:
    from app.routers.internal import _same

    assert _same("é" * 32, "i" * 32) is False and _same(None, "i" * 32) is False and _same("", "") is False
    assert _same("i" * 32, "i" * 32) is True


def test_step_route_rejects_before_validating_the_body(client: TestClient) -> None:
    assert client.post("/api/internal/steps/echo-internal", content=b"not json").status_code == 401


def test_step_route_runs_the_step(client: TestClient) -> None:
    r = client.post("/api/internal/steps/echo-internal", json={"a": 1}, headers=INTERNAL)
    assert r.status_code == 200 and r.json() == {"echo": {"a": 1}}


def test_cron_secret_does_not_open_the_step_route_and_vice_versa(client: TestClient) -> None:
    assert client.post("/api/internal/steps/echo-internal", json={}, headers=CRON).status_code == 401
    assert client.get("/api/internal/cron/daily", headers=INTERNAL).status_code == 401


def test_unknown_step_is_404(client: TestClient) -> None:
    assert client.post("/api/internal/steps/nope", json={}, headers=INTERNAL).status_code == 404


@pytest.mark.parametrize(
    "headers", [{}, {"Authorization": "Bearer wrong"}, {"Authorization": "c" * 32}, {"Authorization": "Bearer "}]
)
def test_cron_rejects_a_missing_or_wrong_secret(client: TestClient, headers: dict[str, str]) -> None:
    assert client.get("/api/internal/cron/daily", headers=headers).status_code == 401


def test_internal_routes_are_not_in_the_openapi_document() -> None:
    paths = app.openapi()["paths"]
    assert not any(p.startswith("/api/internal") for p in paths)
    assert "/api/v1/subjects" in paths  # the browser-facing routes are


def test_cron_runs_every_task_and_summarises(client: TestClient, db: FakeDB) -> None:
    r = client.get("/api/internal/cron/daily", headers=CRON)
    assert r.status_code == 200
    body = r.json()
    assert {
        "keep_alive",
        "purged",
        "sandbox_guard",
        "topic_matches",
        "topic_statuses_rebuilt",
        "insights",
        "usage",
    } <= set(body)
    assert "failed" not in body and body["duration_ms"] >= 0
    assert db.called("purge_expired") == [{}]


def test_one_failing_task_does_not_stop_the_others(client: TestClient, db: FakeDB) -> None:
    db.responses["purge_expired"] = RuntimeError("db hiccup")
    body = client.get("/api/internal/cron/daily", headers=CRON).json()
    assert body["failed"] == ["purged"] and "usage" in body and "db hiccup" not in str(body)
