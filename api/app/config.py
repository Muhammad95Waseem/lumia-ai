"""Settings read once at start-up. A missing or malformed value stops the process (TD 4.9, 9.6)."""

from functools import lru_cache
from typing import Self

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Every setting is read once at startup. A missing or malformed value stops the process."""

    # hide_input_in_errors: a start-up failure names the bad field but never prints the values (secrets) it was given
    model_config = SettingsConfigDict(extra="ignore", hide_input_in_errors=True)

    app_env: str = Field(pattern="^(local|preview|production)$")
    allowed_origins: list[str]

    supabase_url: str
    supabase_secret_key: SecretStr
    gemini_api_key: SecretStr
    gemini_model: str
    sandbox_snapshot_id: str
    cron_secret: SecretStr
    internal_api_secret: SecretStr
    workflow_start_secret: SecretStr
    web_internal_url: str  # base URL of lumia-web, used to start Workflow runs (SD9)

    # usage limits: defaults live in app/limits.py; any LIMIT_* variable overrides one
    gemini_daily_ceiling: int = Field(default=500, ge=1)
    sandbox_max_concurrent: int = Field(default=2, ge=1)
    max_courses_in_progress: int = Field(default=3, ge=1)
    max_courses_stored: int = Field(default=10, ge=1)

    @field_validator("supabase_secret_key")
    @classmethod
    def _secret_key_format(cls, v: SecretStr) -> SecretStr:
        if not v.get_secret_value().startswith("sb_secret_"):
            raise ValueError("SUPABASE_SECRET_KEY must be a Supabase secret key (sb_secret_...)")
        return v

    @field_validator("cron_secret", "internal_api_secret", "workflow_start_secret")
    @classmethod
    def _long_enough(cls, v: SecretStr) -> SecretStr:
        if len(v.get_secret_value()) < 32:
            raise ValueError("secrets must be at least 32 characters")
        return v

    @field_validator("supabase_url", "web_internal_url")
    @classmethod
    def _no_trailing_slash(cls, v: str) -> str:
        if not v.startswith(("http://", "https://")):
            raise ValueError("must be an http(s) URL")
        return v.rstrip("/")

    @model_validator(mode="after")
    def _production_rules(self) -> Self:
        if self.app_env == "production":
            for origin in self.allowed_origins:
                if origin == "*" or origin.startswith("http://"):
                    raise ValueError("ALLOWED_ORIGINS must list exact https origins in production")
            if not self.web_internal_url.startswith("https://"):
                raise ValueError("WEB_INTERNAL_URL must be https in production")
        elif "*" in self.allowed_origins:
            raise ValueError("ALLOWED_ORIGINS must list exact origins, never *")
        return self

    @property
    def jwks_url(self) -> str:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    @property
    def issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # values come from the environment
