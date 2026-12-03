from types import SimpleNamespace
from typing import Any

import pytest
from google.genai import errors
from pydantic import BaseModel

from app import gemini
from app.errors import AppError


class Answer(BaseModel):
    value: int


def test_retries_never_include_429(settings: Any) -> None:
    opts = gemini.make_client(settings)._api_client._http_options.retry_options  # noqa: SLF001
    assert opts is not None and opts.http_status_codes is not None
    assert 429 not in opts.http_status_codes and {500, 503} <= set(opts.http_status_codes)


def test_error_mapping() -> None:
    busy = gemini._map(errors.APIError(429, {"error": {"message": "quota"}}))  # noqa: SLF001
    assert (busy.status, busy.code) == (503, "ai_busy")
    other = gemini._map(errors.APIError(500, {"error": {"message": "x"}}))  # noqa: SLF001
    assert (other.status, other.code) == (503, "ai_unavailable")
    assert gemini._map(RuntimeError("boom")).code == "ai_unavailable"  # noqa: SLF001


class FakeModels:
    def __init__(self, outcomes: list[Any]) -> None:
        self.outcomes, self.calls = outcomes, []

    async def generate_content(self, *, model: str, contents: list[Any], config: Any) -> Any:
        self.calls.append((model, contents, config))
        out = self.outcomes.pop(0)
        if isinstance(out, Exception):
            raise out
        return SimpleNamespace(text=out, usage_metadata=SimpleNamespace(prompt_token_count=5, candidates_token_count=3))


def client_with(*outcomes: Any) -> tuple[gemini.Gemini, FakeModels]:
    models = FakeModels(list(outcomes))
    from app.config import get_settings

    fake = SimpleNamespace(aio=SimpleNamespace(models=models))
    return gemini.Gemini(get_settings(), client=fake), models


async def test_generate_json_valid() -> None:
    ai, models = client_with('{"value": 4}')
    assert (await ai.generate_json(Answer, system="s", prompt="p")).value == 4
    model, _, config = models.calls[0]
    assert (
        model == "test-model" and config.response_mime_type == "application/json" and config.response_schema is Answer
    )


async def test_generate_json_repairs_once() -> None:
    ai, models = client_with('{"value": "x"}', '{"value": 9}')
    assert (await ai.generate_json(Answer, system="s", prompt="p")).value == 9
    assert len(models.calls) == 2 and "invalid" in models.calls[1][1][-1].parts[0].text


async def test_generate_json_fails_after_one_repair() -> None:
    ai, models = client_with("not json", "still not json")
    with pytest.raises(AppError) as err:
        await ai.generate_json(Answer, system="s", prompt="p")
    assert err.value.code == "ai_invalid_output" and len(models.calls) == 2


async def test_generate_json_maps_provider_errors_without_retry_here() -> None:
    ai, models = client_with(errors.APIError(429, {"error": {"message": "quota"}}))
    with pytest.raises(AppError) as err:
        await ai.generate_json(Answer, system="s", prompt="p")
    assert err.value.code == "ai_busy" and len(models.calls) == 1


async def test_stream_text_yields_and_maps_errors() -> None:
    class Streaming:
        def __init__(self, fail: bool) -> None:
            self.fail = fail

        async def generate_content_stream(self, **_: Any) -> Any:
            async def gen() -> Any:
                yield SimpleNamespace(text="Hel")
                yield SimpleNamespace(text=None)
                if self.fail:
                    raise RuntimeError("dropped")
                yield SimpleNamespace(text="lo")

            return gen()

    from app.config import get_settings

    ok = gemini.Gemini(get_settings(), client=SimpleNamespace(aio=SimpleNamespace(models=Streaming(False))))
    assert [t async for t in ok.stream_text(system="s", contents=[])] == ["Hel", "lo"]
    bad = gemini.Gemini(get_settings(), client=SimpleNamespace(aio=SimpleNamespace(models=Streaming(True))))
    with pytest.raises(AppError) as err:
        [t async for t in bad.stream_text(system="s", contents=[])]
    assert err.value.code == "ai_unavailable"
