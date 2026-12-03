import pytest

from app import slots
from app.errors import AppError
from tests.conftest import USER_A, FakeDB


@pytest.fixture(autouse=True)
def _fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(slots, "POLL_SECONDS", 0.001)
    monkeypatch.setattr(slots, "WAIT_SECONDS", 0.05)


async def test_acquire_and_release() -> None:
    db = FakeDB(acquire_slot="slot-9", release_slot=None)
    async with slots.gemini_slot(db, USER_A):
        assert db.called("release_slot") == []
    assert db.called("acquire_slot") == [
        {"p_resource": "gemini", "p_owner": USER_A, "p_max_total": 3, "p_max_per_owner": 3, "p_ttl_seconds": 90}
    ]
    assert db.called("release_slot") == [{"p_resource": "gemini", "p_slot": "slot-9"}]


async def test_busy_is_retried_until_a_slot_frees() -> None:
    answers = iter(["busy", "owner_busy", "slot-2"])
    db = FakeDB(acquire_slot=lambda p: next(answers), release_slot=None)
    async with slots.gemini_slot(db, USER_A):
        pass
    assert len(db.called("acquire_slot")) == 3


async def test_busy_for_too_long_is_503_ai_busy_and_nothing_to_release() -> None:
    db = FakeDB(acquire_slot="busy", release_slot=None)
    with pytest.raises(AppError) as err:
        async with slots.gemini_slot(db, USER_A):
            raise AssertionError("must not run")
    assert (err.value.status, err.value.code) == (503, "ai_busy") and db.called("release_slot") == []


async def test_released_when_the_body_fails() -> None:
    db = FakeDB(acquire_slot="slot-3", release_slot=None)
    with pytest.raises(RuntimeError):
        async with slots.gemini_slot(db, USER_A):
            raise RuntimeError("generation failed")
    assert db.called("release_slot") == [{"p_resource": "gemini", "p_slot": "slot-3"}]


async def test_release_failure_does_not_mask_the_result() -> None:
    db = FakeDB(acquire_slot="slot-4", release_slot=RuntimeError("db down"))
    async with slots.gemini_slot(db, USER_A):
        pass
