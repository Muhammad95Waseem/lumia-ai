import time
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.conftest import USER_A, USER_B, FakeDB, headers_for

A, B = headers_for(USER_A), headers_for(USER_B)


@pytest.fixture(autouse=True)
def _profiles(db: FakeDB) -> None:
    db.tables["profiles"] = [
        {"user_id": USER_A, "first_name": "Ada", "last_name": "Lovelace", "timezone": "UTC"},
        {"user_id": USER_B, "first_name": "Bob", "last_name": "Ray", "timezone": "UTC"},
    ]


def test_every_route_needs_a_session(client: TestClient) -> None:
    for method, path in (
        ("get", "/api/v1/limits"),
        ("patch", "/api/v1/profile"),
        ("post", "/api/v1/profile/learning/reset"),
        ("delete", "/api/v1/account"),
    ):
        assert getattr(client, method)(path).status_code == 401, path


def test_limits_lists_every_activity(client: TestClient, db: FakeDB) -> None:
    db.tables["usage_quotas"] = [
        {"owner": USER_A, "window_key": f"d:{time.strftime('%Y-%m-%d', time.gmtime())}", "activity": "chat", "used": 2}
    ]
    body = client.get("/api/v1/limits", headers=A).json()
    assert set(body["activities"]) == {
        "chat",
        "quiz_gen",
        "quiz_attempt",
        "task_gen",
        "run",
        "submit",
        "course_gen",
        "insights",
    }
    assert body["activities"]["chat"]["daily"]["used"] == 2 and body["activities"]["chat"]["weekly"]["limit"] == 300
    assert client.get("/api/v1/limits", headers=B).json()["activities"]["chat"]["daily"]["used"] == 0


def test_update_profile(client: TestClient, db: FakeDB) -> None:
    r = client.patch("/api/v1/profile", json={"first_name": "  Augusta ", "timezone": "Asia/Karachi"}, headers=A)
    assert r.status_code == 200 and r.json() == {
        "first_name": "Augusta",
        "last_name": "Lovelace",
        "timezone": "Asia/Karachi",
    }
    assert db.tables["profiles"][1]["first_name"] == "Bob"  # only the caller's row changed


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"first_name": "   "},
        {"timezone": "Mars/Base"},
        {"first_name": "x" * 61},
        {"user_id": USER_B},
        {"first_name": ""},
    ],
    ids=["empty", "blank", "bad-zone", "too-long", "unknown-field", "zero-length"],
)
def test_update_profile_rejects_bad_input(client: TestClient, db: FakeDB, body: dict[str, Any]) -> None:
    r = client.patch("/api/v1/profile", json=body, headers=A)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert db.tables["profiles"][0]["first_name"] == "Ada"


def test_reset_learning_profile(client: TestClient, db: FakeDB) -> None:
    db.responses["reset_chat_summaries"] = 0
    db.tables["learning_profiles"] = [
        {
            "user_id": USER_A,
            "goals": ["x"],
            "style_prefs": {"a": "b"},
            "subject_levels": {"py": "x"},
            "struggle_topics": ["y"],
        },
        {"user_id": USER_B, "goals": ["keep"], "style_prefs": {}, "subject_levels": {}, "struggle_topics": []},
    ]
    assert client.post("/api/v1/profile/learning/reset", headers=A).status_code == 204
    mine, theirs = db.tables["learning_profiles"]
    assert (mine["goals"], mine["style_prefs"], mine["subject_levels"], mine["struggle_topics"]) == ([], {}, {}, [])
    assert theirs["goals"] == ["keep"]
    assert db.called("reset_chat_summaries") == [{"p_user": USER_A}]  # chat memory is cleared with the profile


# ------------------------------------------------------------------ deletion
def seed_user_data(db: FakeDB) -> None:
    db.tables["subjects"] = [{"user_id": USER_A, "name": "Algorithms"}, {"user_id": USER_B, "name": "Algorithms"}]
    db.tables["usage_quotas"] = [{"owner": USER_A, "window_key": "d:x", "activity": "chat", "used": 1}]


def delete(client: TestClient, confirmation: str = "DELETE", who: dict[str, str] = A) -> Any:
    return client.request("DELETE", "/api/v1/account", json={"confirmation": confirmation}, headers=who)


def test_delete_account_in_the_required_order(client: TestClient, db: FakeDB) -> None:
    seed_user_data(db)
    assert delete(client).status_code == 204
    assert db.order == ["sign_out", "purge_user_data", "delete_user"]
    assert db.called("purge_user_data") == [{"p_user": USER_A}]
    assert [r["user_id"] for r in db.tables["subjects"]] == [USER_B]  # the other user is untouched


@pytest.mark.parametrize("word", ["delete", "yes", " ", "DELETE ME"])
def test_wrong_confirmation_deletes_nothing(client: TestClient, db: FakeDB, word: str) -> None:
    assert delete(client, word).status_code == 422 and db.order == []


def test_confirmation_may_have_surrounding_spaces(client: TestClient, db: FakeDB) -> None:
    assert delete(client, "  DELETE ").status_code == 204


def test_stale_sign_in_requires_reauthentication(
    client: TestClient, db: FakeDB, claims_override: dict[str, Any]
) -> None:
    claims_override[USER_A] = {"amr": [{"method": "password", "timestamp": int(time.time()) - 3600}]}
    r = delete(client)
    assert r.status_code == 401 and r.json()["error"]["details"]["reason"] == "reauthentication_required"
    assert db.order == []


def test_a_failed_purge_stops_before_the_auth_user_is_deleted(client: TestClient, db: FakeDB) -> None:
    db.responses["purge_user_data"] = RuntimeError("db down")
    r = delete(client)
    assert r.status_code == 500 and r.json()["error"]["code"] == "internal_error" and "db down" not in r.text
    assert db.order == ["sign_out", "purge_user_data"]


def test_a_failed_session_revocation_stops_everything(client: TestClient, db: FakeDB) -> None:
    db.auth_failures["sign_out"] = RuntimeError("auth down")
    assert delete(client).status_code == 500 and db.order == ["sign_out"]


def test_a_failed_auth_delete_is_reported_not_hidden(client: TestClient, db: FakeDB) -> None:
    db.auth_failures["delete_user"] = RuntimeError("auth down")
    assert delete(client).status_code == 500


def test_leftover_data_after_deletion_is_an_error(
    client: TestClient, db: FakeDB, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def keep(id: str, should_soft_delete: bool = False) -> None:  # noqa: A002
        db.order.append("delete_user")  # the cascade did not happen

    seed_user_data(db)
    monkeypatch.setattr(db.auth.admin, "delete_user", keep)
    r = delete(client)
    assert r.status_code == 500 and "could not be deleted" in r.json()["error"]["message"]
