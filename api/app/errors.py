"""AppError, the one error envelope and its handlers (TD 4.7, 5.2)."""

import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("lumia")


class AppError(Exception):
    """An error the client is allowed to see. `code` is stable; `message` is safe text."""

    def __init__(self, status: int, code: str, message: str, **details: object) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def envelope(code: str, message: str, request_id: str | None, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {}, "request_id": request_id}}


def _retry_after(details: dict[str, Any]) -> dict[str, str]:
    """Retry-After for 429 responses (PRD SEC-9), derived from `resets_at` when present."""
    raw = details.get("resets_at")
    if not isinstance(raw, str):
        return {}
    try:
        seconds = int((datetime.fromisoformat(raw) - datetime.now(UTC)).total_seconds())
    except ValueError:
        return {}
    return {"Retry-After": str(max(seconds, 1))}


_HTTP_CODES = {401: "unauthenticated", 404: "not_found"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        rid = getattr(request.state, "request_id", None)
        headers = _retry_after(exc.details) if exc.status == 429 else {}
        return JSONResponse(envelope(exc.code, exc.message, rid, exc.details), status_code=exc.status, headers=headers)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        rid = getattr(request.state, "request_id", None)
        # Only the path and the message are returned, never the submitted value (TD 4.3).
        fields = [
            {"field": ".".join(str(p) for p in e["loc"][1:]) or "body", "message": e["msg"]} for e in exc.errors()
        ]
        return JSONResponse(
            envelope("validation_error", "The request is not valid.", rid, {"fields": fields}),
            status_code=422,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        rid = getattr(request.state, "request_id", None)
        code = _HTTP_CODES.get(exc.status_code, "validation_error" if exc.status_code < 500 else "internal_error")
        message = "Not found." if exc.status_code == 404 else "The request could not be processed."
        return JSONResponse(envelope(code, message, rid), status_code=exc.status_code)

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, exc: Exception) -> JSONResponse:
        rid = getattr(request.state, "request_id", None)
        log.exception("unhandled error", extra={"request_id": rid})
        return JSONResponse(envelope("internal_error", "Something went wrong. Please try again.", rid), status_code=500)
