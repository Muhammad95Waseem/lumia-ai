import inspect
import typing
from collections.abc import AsyncIterator, Callable
from datetime import datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings, get_settings
from app.main import app


def test_app_mounts_every_router_of_the_integrated_project(client: TestClient) -> None:
    paths = set(app.openapi()["paths"])
    assert {"/api/health", "/api/v1/subjects", "/api/v1/limits", "/api/v1/profile"} <= paths
    for prefix in ("/api/v1/chat", "/api/v1/quiz", "/api/v1/sandbox", "/api/v1/courses", "/api/v1/insights"):
        assert any(p.startswith(prefix) for p in paths), prefix  # every agent's router is mounted
    assert client.get("/api/internal/cron/daily").status_code == 401  # mounted, and closed


def test_a_missing_router_module_is_skipped_but_other_errors_are_raised(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.deps import import_optional

    assert import_optional("app.routers.does_not_exist") is None
    with pytest.raises(ModuleNotFoundError):  # a module that exists but imports something missing is a real error
        import sys
        import types

        broken = types.ModuleType("broken_for_test")
        monkeypatch.setitem(sys.modules, "broken_for_test", broken)
        monkeypatch.setattr(
            "importlib.import_module",
            lambda name: (_ for _ in ()).throw(ModuleNotFoundError("x", name="some_dependency")),
        )
        import_optional("broken_for_test")


def test_health_answers_without_a_database(client: TestClient) -> None:
    class Exploding:
        def __getattr__(self, name: str) -> Any:
            raise AssertionError("health must not touch the database")

    from app.deps import get_db

    app.dependency_overrides[get_db] = lambda: Exploding()
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert r.headers["x-request-id"] and r.headers["cache-control"] == "no-store"


def test_cors_allows_the_web_origin_and_put(client: TestClient) -> None:
    pre = client.options(
        "/api/v1/subjects",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert pre.status_code == 200 and pre.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "PUT" in pre.headers["access-control-allow-methods"]
    evil = client.options(
        "/api/v1/subjects", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}
    )
    assert "access-control-allow-origin" not in evil.headers


def test_documentation_endpoints_are_not_served(client: TestClient) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


# ------------------------------------------------------------------ settings
def settings_from(env: dict[str, str]) -> Settings:
    import json

    values: dict[str, Any] = {k.lower(): v for k, v in env.items()}
    values["allowed_origins"] = json.loads(
        values["allowed_origins"]
    )  # init values skip the environment's JSON decoding
    return Settings(_env_file=None, **values)


def good_env() -> dict[str, str]:
    from tests.conftest import ENV

    return dict(ENV)


@pytest.mark.parametrize(
    "key",
    ["APP_ENV", "ALLOWED_ORIGINS", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "GEMINI_API_KEY", "GEMINI_MODEL", "SANDBOX_SNAPSHOT_ID",
     "CRON_SECRET", "INTERNAL_API_SECRET", "WORKFLOW_START_SECRET", "WEB_INTERNAL_URL"],
)  # fmt: skip
def test_a_missing_variable_stops_the_process(monkeypatch: pytest.MonkeyPatch, key: str) -> None:
    monkeypatch.delenv(key)
    get_settings.cache_clear()
    try:
        with pytest.raises(ValidationError, match=key.lower()):
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_settings_reject_unsafe_values() -> None:
    env = good_env()
    for bad in ({"CRON_SECRET": "short"}, {"WORKFLOW_START_SECRET": "short"}, {"SUPABASE_SECRET_KEY": "eyJ-legacy-service-role-key-" + "x" * 20},
                {"ALLOWED_ORIGINS": '["*"]'}, {"APP_ENV": "staging"}, {"WEB_INTERNAL_URL": "ftp://web"}):  # fmt: skip
        with pytest.raises(ValidationError):
            settings_from(env | bad)


def test_production_requires_exact_https_origins() -> None:
    prod = good_env() | {"APP_ENV": "production", "WEB_INTERNAL_URL": "https://web.example"}
    assert settings_from(prod | {"ALLOWED_ORIGINS": '["https://lumia.example"]'}).app_env == "production"
    for bad in ({"ALLOWED_ORIGINS": '["http://lumia.example"]'}, {"ALLOWED_ORIGINS": '["https://a.example","*"]'}):
        with pytest.raises(ValidationError):
            settings_from(prod | bad)
    with pytest.raises(ValidationError):
        settings_from(prod | {"ALLOWED_ORIGINS": '["https://lumia.example"]', "WEB_INTERNAL_URL": "http://web.example"})


def test_secrets_never_appear_in_repr(settings: Settings) -> None:
    text = repr(settings)
    for secret in ("x" * 30, "c" * 32, "i" * 32, "w" * 32, "test-key"):
        assert secret not in text


def test_trailing_slash_is_removed_from_urls() -> None:
    assert (
        settings_from(good_env() | {"WEB_INTERNAL_URL": "http://localhost:3001/"}).web_internal_url
        == "http://localhost:3001"
    )


# ----------------------------------------------- Contract 5.1-5.3 and 5.7: every signature exists exactly as written
def params(fn: Callable[..., Any]) -> list[tuple[str, Any]]:
    hints = typing.get_type_hints(fn)
    return [(n, hints.get(n)) for n in inspect.signature(fn).parameters]


def test_contract_5_1() -> None:
    from supabase import AsyncClient

    from app import deps, slots, sse
    from app.gemini import Gemini

    assert (
        params(deps.get_db) == [("request", deps.Request)]
        and typing.get_type_hints(deps.get_db)["return"] is AsyncClient
    )
    assert (
        params(deps.get_gemini) == [("request", deps.Request)]
        and typing.get_type_hints(deps.get_gemini)["return"] is Gemini
    )
    for alias in ("Db", "Cfg", "Ai", "User"):
        assert hasattr(deps, alias)
    assert [n for n, _ in params(sse.sse)] == ["event", "data"] and [n for n, _ in params(sse.sse_response)] == ["gen"]
    assert [n for n, _ in params(slots.gemini_slot)] == ["db", "user_id"]


def test_contract_5_2() -> None:
    import dataclasses

    from app import events

    assert [f.name for f in dataclasses.fields(events.RecordedEvent)] == ["event_id", "created", "points"]
    assert events.RecordedEvent.__dataclass_params__.frozen
    sig = inspect.signature(events.record)
    assert list(sig.parameters) == [
        "db",
        "user_id",
        "type",
        "ref_key",
        "idempotency_key",
        "course_id",
        "activity_id",
        "payload",
        "occurred_at",
    ]
    assert all(sig.parameters[n].kind is inspect.Parameter.KEYWORD_ONLY for n in list(sig.parameters)[2:])
    assert sig.parameters["course_id"].default is None and sig.parameters["occurred_at"].default is None
    assert typing.get_args(events.EventType) == (
        "reading_completed",
        "quiz_submitted",
        "coding_submitted",
        "coding_first_pass",
    )


def test_contract_5_3() -> None:
    from app import jobs

    assert list(inspect.signature(jobs.step).parameters) == ["name"]
    assert list(inspect.signature(jobs.create_job).parameters) == ["db", "user_id", "kind", "input"]
    assert list(inspect.signature(jobs.get_job).parameters) == ["db", "user_id", "job_id"]
    sig = inspect.signature(jobs.update_progress)
    assert list(sig.parameters) == ["db", "job_id", "status", "progress", "error_code"]
    assert all(sig.parameters[n].kind is inspect.Parameter.KEYWORD_ONLY for n in ("status", "progress", "error_code"))
    assert list(inspect.signature(jobs.run_step).parameters) == ["db", "cfg", "ai", "name", "payload"]
    assert list(inspect.signature(jobs.start_workflow).parameters) == ["cfg", "name", "payload"]
    for fn in (jobs.create_job, jobs.get_job, jobs.update_progress, jobs.run_step, jobs.start_workflow):
        assert inspect.iscoroutinefunction(fn)
    assert typing.get_args(typing.get_type_hints(jobs.create_job)["kind"]) == ("course_generation", "tutor_insight")


def test_contract_5_7() -> None:
    import dataclasses

    from app.services import profile

    assert [f.name for f in dataclasses.fields(profile.LearnerSummary)] == ["text"]
    assert list(inspect.signature(profile.learner_summary).parameters) == ["db", "user_id"]
    assert inspect.iscoroutinefunction(profile.learner_summary)


def test_gemini_slot_is_an_async_context_manager() -> None:
    from app.slots import gemini_slot

    assert hasattr(gemini_slot, "__wrapped__") and inspect.isasyncgenfunction(gemini_slot.__wrapped__)
    assert AsyncIterator and datetime  # imported for the annotations above


# ------------------------------------------------------------------ lifespan
def test_lifespan_creates_the_clients_once(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.main as main_module

    created: list[tuple[str, str]] = []

    async def fake_client(url: str, key: str, options: Any) -> object:
        created.append((url, key))
        return object()

    monkeypatch.setattr(main_module, "acreate_client", fake_client)
    with TestClient(app) as started:
        assert started.get("/api/health").status_code == 200
        assert app.state.db is not None and app.state.gemini is not None
    assert created == [("https://abc.supabase.co", "sb_secret_" + "x" * 30)]


def test_a_malformed_limit_variable_stops_start_up_not_the_first_request(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LIMIT_RUN_DAILY", "lots")
    with pytest.raises(ValueError, match="LIMIT_RUN_DAILY"), TestClient(app):
        pass


def test_a_start_up_failure_names_the_field_but_never_prints_secret_values(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CRON_SECRET", "too-short")
    monkeypatch.setenv("GEMINI_API_KEY", "super-secret-gemini-key-value")
    get_settings.cache_clear()
    try:
        with pytest.raises(ValidationError) as err:
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    text = str(err.value)
    assert "cron_secret" in text and "too-short" not in text and "super-secret-gemini-key-value" not in text
    assert "sb_secret_" not in text and "input_value" not in text
