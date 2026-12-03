from typing import Any

import httpx
import pytest

from app import jobs
from app.errors import AppError
from tests.conftest import USER_A, USER_B, FakeAI, FakeDB

JOB = "33333333-3333-4333-8333-333333333333"


@pytest.fixture(autouse=True)
def _registry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(jobs, "_STEPS", dict(jobs._STEPS))  # noqa: SLF001


def test_duplicate_step_name_raises_at_import() -> None:
    @jobs.step("dup-test")
    async def first(db: Any, cfg: Any, ai: Any, payload: dict[str, Any]) -> dict[str, Any]:
        return {}

    with pytest.raises(RuntimeError, match="dup-test"):
        jobs.step("dup-test")(first)


def test_match_topics_is_registered_by_the_steps_package() -> None:
    assert jobs.has_step("match-topics")


async def test_run_step_calls_the_handler(settings: Any) -> None:
    @jobs.step("echo-test")
    async def echo(db: Any, cfg: Any, ai: Any, payload: dict[str, Any]) -> dict[str, Any]:
        return {"got": payload["x"]}

    assert await jobs.run_step(FakeDB(), settings, FakeAI(), "echo-test", {"x": 1}) == {"got": 1}


async def test_unknown_step_is_404(settings: Any) -> None:
    with pytest.raises(AppError) as err:
        await jobs.run_step(FakeDB(), settings, FakeAI(), "no-such-step", {})
    assert err.value.status == 404


async def test_create_and_get_job() -> None:
    db = FakeDB()
    job_id = await jobs.create_job(db, USER_A, "course_generation", {"topic": "graphs"})
    row = await jobs.get_job(db, USER_A, job_id)
    assert row["user_id"] == USER_A and row["input"] == {"topic": "graphs"}
    assert db.tables["jobs"][0]["kind"] == "course_generation"


async def test_foreign_or_malformed_job_is_404() -> None:
    db = FakeDB()
    job_id = await jobs.create_job(db, USER_A, "tutor_insight", {})
    for who, ident in ((USER_B, job_id), (USER_A, "not-a-uuid"), (USER_A, JOB)):
        with pytest.raises(AppError) as err:
            await jobs.get_job(db, who, ident)
        assert err.value.status == 404 and err.value.code == "not_found"


async def test_update_progress_changes_only_what_is_given() -> None:
    db = FakeDB()
    db.tables["jobs"] = [{"id": JOB, "status": "queued", "progress": {}, "error_code": None}]
    await jobs.update_progress(db, JOB, status="running", progress={"step": 1})
    assert db.tables["jobs"][0] == {"id": JOB, "status": "running", "progress": {"step": 1}, "error_code": None}
    await jobs.update_progress(db, JOB, error_code="ai_busy")
    assert db.tables["jobs"][0]["error_code"] == "ai_busy" and db.tables["jobs"][0]["status"] == "running"
    before = len(db.queries)
    await jobs.update_progress(db, JOB)
    assert len(db.queries) == before  # nothing to change, no query


def patch_http(monkeypatch: pytest.MonkeyPatch, handler: Any) -> None:
    real = httpx.AsyncClient
    monkeypatch.setattr(jobs.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


async def test_start_workflow_posts_with_the_secret(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(202)

    patch_http(monkeypatch, handler)
    await jobs.start_workflow(settings, "topic-matching", {"event_id": "e"})
    assert str(seen[0].url) == "http://localhost:3001/api/workflows/topic-matching"
    assert seen[0].headers["x-workflow-secret"] == "w" * 32 and seen[0].read() == b'{"event_id":"e"}'


@pytest.mark.parametrize("failure", ["status", "network"])
async def test_start_workflow_failure_is_a_502(settings: Any, monkeypatch: pytest.MonkeyPatch, failure: str) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if failure == "network":
            raise httpx.ConnectError("down")
        return httpx.Response(401)

    patch_http(monkeypatch, handler)
    with pytest.raises(AppError) as err:
        await jobs.start_workflow(settings, "topic-matching", {})
    assert err.value.status == 502 and "w" * 32 not in err.value.message
