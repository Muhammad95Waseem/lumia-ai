"""Builds the app: middleware, lifespan, error handlers, health and the guarded router loading (Contract 5.1)."""

import logging
import time
import uuid
from collections.abc import AsyncIterator, MutableMapping
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from supabase import AsyncClientOptions, acreate_client

from app import limits
from app.config import get_settings
from app.deps import import_optional
from app.errors import install_error_handlers
from app.gemini import Gemini

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("lumia")

ROUTER_MODULES = ("account", "dashboard", "internal", "chat", "courses", "insights", "quiz", "sandbox")

SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "strict-transport-security": "max-age=63072000; includeSubDomains",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
}


class RequestContextMiddleware:
    """Request id, security headers, `Cache-Control: no-store` and one log line per request (TD 4.8, 9.10).

    Plain ASGI rather than BaseHTTPMiddleware so a client disconnect reaches a streaming generator (TD 4.6)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
        request_id = headers.get("x-vercel-id") or uuid.uuid4().hex
        state: MutableMapping[str, Any] = scope.setdefault("state", {})
        state["request_id"] = request_id
        started, status = time.monotonic(), 500

        async def send_with_headers(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                out = {k.decode().lower(): v.decode() for k, v in message["headers"]}
                out.setdefault("cache-control", "no-store")
                out.update(SECURITY_HEADERS)
                out["x-request-id"] = request_id
                message["headers"] = [(k.encode(), v.encode()) for k, v in out.items()]
            await send(message)

        try:
            await self.app(scope, receive, send_with_headers)
        finally:
            log.info(
                "request",
                extra={
                    "request_id": request_id,
                    "method": scope["method"],
                    "route": scope["path"],
                    "status": status,
                    "duration_ms": int((time.monotonic() - started) * 1000),
                },
            )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()  # fails fast on a missing or malformed variable
    limits.validate_env()
    app.state.db = await acreate_client(
        settings.supabase_url,
        settings.supabase_secret_key.get_secret_value(),
        AsyncClientOptions(auto_refresh_token=False, persist_session=False, postgrest_client_timeout=15),
    )
    app.state.gemini = Gemini(settings)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title="Lumia AI API", version="1.0.0", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )
    install_error_handlers(application)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["authorization", "content-type", "idempotency-key"],
        expose_headers=["x-request-id", "retry-after"],
    )
    application.add_middleware(RequestContextMiddleware)

    @application.get("/api/health")
    async def health() -> dict[str, str]:  # no database call (TD 5.6)
        return {"status": "ok"}

    for name in ROUTER_MODULES:
        module = import_optional(f"app.routers.{name}")
        if module is not None:
            application.include_router(module.router)
    return application


app = create_app()
