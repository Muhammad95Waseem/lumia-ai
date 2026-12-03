"""The only module that imports google.genai (TD 7.1). One model, no fallback, no second provider."""

from collections.abc import AsyncIterator
from typing import Any, TypeVar

from google import genai
from google.genai import errors, types
from pydantic import BaseModel, ValidationError

from app.config import Settings
from app.errors import AppError, log

T = TypeVar("T", bound=BaseModel)


def make_client(settings: Settings) -> genai.Client:
    return genai.Client(
        api_key=settings.gemini_api_key.get_secret_value(),
        http_options=types.HttpOptions(
            timeout=60_000,  # milliseconds
            # 429 is deliberately absent: it means a quota is exhausted, and retrying only wastes the next request.
            retry_options=types.HttpRetryOptions(attempts=3, http_status_codes=[500, 502, 503, 504]),
        ),
    )


def _map(exc: Exception) -> AppError:
    if isinstance(exc, errors.APIError) and exc.code == 429:
        return AppError(503, "ai_busy", "AI is busy. Retry in a minute.")
    log.warning("gemini failure", extra={"kind": type(exc).__name__, "code": getattr(exc, "code", None)})
    return AppError(503, "ai_unavailable", "AI is unavailable right now. Please retry.")


def _log_usage(response: Any) -> None:
    """Token counts only, never content (TD 7.7)."""
    meta = getattr(response, "usage_metadata", None)
    if meta is not None:
        log.info(
            "gemini usage",
            extra={
                "prompt_tokens": getattr(meta, "prompt_token_count", None),
                "output_tokens": getattr(meta, "candidates_token_count", None),
            },
        )


class Gemini:
    def __init__(self, settings: Settings, client: genai.Client | None = None) -> None:
        self._model = settings.gemini_model
        self._client = client or make_client(settings)

    async def stream_text(
        self, *, system: str, contents: list[types.Content], max_output_tokens: int = 1024
    ) -> AsyncIterator[str]:
        config = types.GenerateContentConfig(
            system_instruction=system, max_output_tokens=max_output_tokens, temperature=0.4
        )
        try:
            stream = await self._client.aio.models.generate_content_stream(
                model=self._model, contents=contents, config=config
            )
            async for chunk in stream:
                if chunk.text:
                    yield chunk.text
        except AppError:
            raise
        except Exception as exc:  # the SDK raises several types; all map to one retryable error
            raise _map(exc) from None

    async def generate_json(self, schema: type[T], *, system: str, prompt: str, max_output_tokens: int = 4096) -> T:
        config = types.GenerateContentConfig(
            system_instruction=system,
            max_output_tokens=max_output_tokens,
            temperature=0.2,
            response_mime_type="application/json",
            response_schema=schema,
        )
        contents: list[types.Content] = [types.Content(role="user", parts=[types.Part(text=prompt)])]
        for _ in range(2):  # one repair attempt
            try:
                resp = await self._client.aio.models.generate_content(
                    model=self._model, contents=contents, config=config
                )
                _log_usage(resp)
                return schema.model_validate_json(resp.text or "")
            except ValidationError as exc:
                # The validation message names fields, not the submitted value; it is cut to 500 characters.
                last_error = str(exc)[:500]
                contents = [
                    *contents,
                    types.Content(
                        role="user",
                        parts=[types.Part(text=f"The JSON was invalid: {last_error}. Return corrected JSON only.")],
                    ),
                ]
            except Exception as exc:
                raise _map(exc) from None
        raise AppError(502, "ai_invalid_output", "The AI returned an unusable answer. Please retry.")
