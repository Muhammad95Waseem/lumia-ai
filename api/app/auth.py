"""Supabase access-token verification (TD 4.4). `user.id` comes only from here."""

import time
from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Any

import jwt
from fastapi import Depends, Header
from jwt import PyJWKClient

from app.config import Settings, get_settings
from app.errors import AppError

REAUTH_WINDOW_SECONDS = 300  # "recent re-authentication" for account deletion (NAV-D3)


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str | None


@dataclass(frozen=True)
class VerifiedSession:
    """A verified token with its claims; used only where the raw token or `amr` is needed."""

    token: str
    claims: dict[str, Any]

    @property
    def user_id(self) -> str:
        return str(self.claims["sub"])


@lru_cache
def _jwks(url: str) -> PyJWKClient:
    return PyJWKClient(url, cache_keys=True, lifespan=600)


def _verify(settings: Settings, authorization: str | None) -> VerifiedSession:
    if not authorization or not authorization.startswith("Bearer "):
        raise AppError(401, "unauthenticated", "Please sign in.")
    token = authorization.removeprefix("Bearer ").strip()
    try:
        key = _jwks(settings.jwks_url).get_signing_key_from_jwt(token).key
        claims = jwt.decode(
            token,
            key,
            algorithms=["ES256", "RS256"],
            audience="authenticated",
            issuer=settings.issuer,
            options={"require": ["exp", "sub", "iss", "aud"]},
        )
    except jwt.PyJWTError:
        raise AppError(401, "unauthenticated", "Your session has expired. Please sign in again.") from None
    if claims.get("role") != "authenticated":
        raise AppError(401, "unauthenticated", "Please sign in.")
    return VerifiedSession(token=token, claims=claims)


def current_user(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> CurrentUser:
    """Verify the Supabase access token locally against the project's public keys.
    Declared with `def` so FastAPI runs it in a worker thread (the key fetch is blocking)."""
    claims = _verify(settings, authorization).claims
    return CurrentUser(id=claims["sub"], email=claims.get("email"))


def current_session(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> VerifiedSession:
    return _verify(settings, authorization)


def signed_in_age_seconds(claims: dict[str, Any], now: float | None = None) -> float:
    """Seconds since the user last proved their identity. A refreshed token keeps the original sign-in
    time in `amr`, so `amr` wins over `iat`, which changes on every refresh."""
    now = time.time() if now is None else now
    stamps = [
        int(a["timestamp"])
        for a in claims.get("amr") or []
        if isinstance(a, dict) and isinstance(a.get("timestamp"), int | float)
    ]
    if stamps:
        return now - max(stamps)
    iat = claims.get("iat")
    return now - float(iat) if isinstance(iat, int | float) else float("inf")


def require_recent_sign_in(session: VerifiedSession) -> None:
    if signed_in_age_seconds(session.claims) > REAUTH_WINDOW_SECONDS:
        raise AppError(
            401, "unauthenticated", "Please confirm your password to continue.", reason="reauthentication_required"
        )


User = Annotated[CurrentUser, Depends(current_user)]
Session = Annotated[VerifiedSession, Depends(current_session)]
