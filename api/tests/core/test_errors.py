from datetime import UTC, datetime, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

from app.errors import AppError, install_error_handlers
from app.main import RequestContextMiddleware


class Body(BaseModel):
    name: str = Field(min_length=3)


def make_app() -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.add_middleware(RequestContextMiddleware)

    @app.get("/app-error")
    async def app_error() -> None:
        raise AppError(404, "not_found", "Nope.", thing="x")

    @app.get("/limit")
    async def limit() -> None:
        reset = (datetime.now(UTC) + timedelta(seconds=90)).isoformat()
        raise AppError(429, "limit_reached", "Full.", resets_at=reset)

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("secret database password hunter2")

    @app.post("/body")
    async def body(b: Body) -> None: ...

    return TestClient(app, raise_server_exceptions=False)


def test_app_error_envelope_has_request_id() -> None:
    r = make_app().get("/app-error", headers={"x-vercel-id": "req-1"})
    assert r.status_code == 404
    assert r.json() == {
        "error": {"code": "not_found", "message": "Nope.", "details": {"thing": "x"}, "request_id": "req-1"}
    }
    assert r.headers["x-request-id"] == "req-1"


def test_validation_error_never_echoes_the_submitted_value() -> None:
    r = make_app().post("/body", json={"name": "zq"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert r.json()["error"]["details"]["fields"][0]["field"] == "name"
    assert "zq" not in r.text and "input" not in r.json()["error"]["details"]["fields"][0]


def test_unknown_route_uses_the_envelope() -> None:
    r = make_app().get("/nothing")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


def test_unexpected_error_is_generic() -> None:
    r = make_app().get("/boom")
    assert r.status_code == 500 and r.json()["error"]["code"] == "internal_error"
    assert "hunter2" not in r.text and r.json()["error"]["request_id"]


def test_429_carries_retry_after() -> None:
    r = make_app().get("/limit")
    assert r.status_code == 429 and 1 <= int(r.headers["retry-after"]) <= 90


def test_security_headers_and_no_store() -> None:
    r = make_app().get("/app-error")
    assert r.headers["cache-control"] == "no-store" and r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY" and "frame-ancestors 'none'" in r.headers["content-security-policy"]
