import time
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from app import auth
from app.errors import AppError

KEY = ec.generate_private_key(ec.SECP256R1())
OTHER_KEY = ec.generate_private_key(ec.SECP256R1())
SUB = "11111111-1111-4111-8111-111111111111"


class _SigningKey:
    key = KEY.public_key()


class _Jwks:
    def get_signing_key_from_jwt(self, token: str) -> _SigningKey:
        return _SigningKey()


@pytest.fixture(autouse=True)
def _keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(auth, "_jwks", lambda url: _Jwks())


def token(settings: Any, key: Any = KEY, **override: Any) -> str:
    claims = {
        "sub": SUB, "email": "a@example.test", "aud": "authenticated", "iss": settings.issuer, "role": "authenticated",
        "exp": int(time.time()) + 600, "iat": int(time.time()),
    } | override  # fmt: skip
    return jwt.encode({k: v for k, v in claims.items() if v is not None}, key, algorithm="ES256")


def user(settings: Any, tok: str | None) -> auth.CurrentUser:
    return auth.current_user(settings, f"Bearer {tok}" if tok else None)


def test_valid_token(settings: Any) -> None:
    assert user(settings, token(settings)) == auth.CurrentUser(id=SUB, email="a@example.test")


@pytest.mark.parametrize(
    "override",
    [
        {"exp": int(time.time()) - 10},
        {"aud": "other"},
        {"iss": "https://evil.example/auth/v1"},
        {"role": "anon"},
        {"sub": None},
    ],
    ids=["expired", "wrong-audience", "wrong-issuer", "wrong-role", "no-subject"],
)
def test_rejected_tokens(settings: Any, override: dict[str, Any]) -> None:
    with pytest.raises(AppError) as err:
        user(settings, token(settings, **override))
    assert err.value.status == 401 and err.value.code == "unauthenticated"


def test_bad_signature(settings: Any) -> None:
    with pytest.raises(AppError) as err:
        user(settings, token(settings, key=OTHER_KEY))
    assert err.value.status == 401


@pytest.mark.parametrize("header", [None, "", "Basic abc", "Bearer"])
def test_missing_or_malformed_header(settings: Any, header: str | None) -> None:
    with pytest.raises(AppError) as err:
        auth.current_user(settings, header)
    assert err.value.status == 401


def test_error_message_does_not_leak_reason(settings: Any) -> None:
    with pytest.raises(AppError) as err:
        user(settings, token(settings, exp=int(time.time()) - 10))
    assert "ExpiredSignature" not in err.value.message and "jwt" not in err.value.message.lower()


def test_session_carries_token_and_claims(settings: Any) -> None:
    tok = token(settings)
    session = auth.current_session(settings, f"Bearer {tok}")
    assert session.token == tok and session.user_id == SUB


def test_sign_in_age_prefers_amr_over_iat() -> None:
    now = 10_000.0
    claims = {"iat": now - 5, "amr": [{"method": "password", "timestamp": now - 4000}]}
    assert auth.signed_in_age_seconds(claims, now) == 4000  # a refreshed token keeps the original sign-in time


def test_sign_in_age_uses_latest_amr_entry_and_falls_back_to_iat() -> None:
    now = 10_000.0
    assert auth.signed_in_age_seconds({"amr": [{"timestamp": now - 900}, {"timestamp": now - 30}]}, now) == 30
    assert auth.signed_in_age_seconds({"iat": now - 60}, now) == 60
    assert auth.signed_in_age_seconds({}, now) == float("inf")


def test_require_recent_sign_in() -> None:
    fresh = auth.VerifiedSession("t", {"sub": SUB, "amr": [{"timestamp": int(time.time()) - 10}]})
    auth.require_recent_sign_in(fresh)
    stale = auth.VerifiedSession("t", {"sub": SUB, "amr": [{"timestamp": int(time.time()) - 3600}]})
    with pytest.raises(AppError) as err:
        auth.require_recent_sign_in(stale)
    assert err.value.status == 401 and err.value.details["reason"] == "reauthentication_required"
