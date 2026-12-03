import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from tests.conftest import USER_A, USER_B, FakeDB, headers_for

A, B = headers_for(USER_A), headers_for(USER_B)
MISSING = str(uuid.uuid4())


def db_error(code: str) -> APIError:
    return APIError({"message": "x", "code": code, "details": "", "hint": ""})


def install_subject_function(db: FakeDB) -> None:
    """Python model of public.create_subject_with_topics: one call creates the subject and its topics."""

    def create(p: dict[str, Any]) -> str:
        sid, now = str(uuid.uuid4()), datetime.now(UTC).isoformat()
        db.tables.setdefault("subjects", []).append(
            {"id": sid, "user_id": p["p_user"], "name": p["p_name"], "created_at": now, "updated_at": now}
        )
        for t in p["p_topics"]:
            db.tables.setdefault("subject_topics", []).append(
                {"id": str(uuid.uuid4()), "subject_id": sid, "user_id": p["p_user"], "name": t, "status": "not_started"}
            )
        return sid

    db.responses["create_subject_with_topics"] = create


@pytest.fixture(autouse=True)
def _functions(db: FakeDB) -> None:
    install_subject_function(db)


def create_subject(
    client: TestClient, who: dict[str, str] = A, name: str = "Algorithms", topics: list[str] | None = None
) -> dict[str, Any]:
    r = client.post("/api/v1/subjects", json={"name": name, "topics": topics or []}, headers=who)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------ subjects
def test_create_subject_with_topics_is_one_function_call(client: TestClient, db: FakeDB) -> None:
    body = create_subject(client, name="  Algorithms ", topics=["Sorting", " Graphs ", "", "  "])
    assert body["name"] == "Algorithms" and [t["name"] for t in body["topics"]] == ["Graphs", "Sorting"]
    assert all(t["status"] == "not_started" for t in body["topics"])
    assert db.called("create_subject_with_topics") == [
        {"p_user": USER_A, "p_name": "Algorithms", "p_topics": ["Sorting", "Graphs"]}
    ]


@pytest.mark.parametrize(
    ("body", "field"),
    [({"name": "   "}, "name"), ({"name": "x" * 101}, "name"), ({"name": "ok", "topics": ["a", "A"]}, "topics.1"),
     ({"name": "ok", "topics": ["x" * 101]}, "topics.0"), ({"name": "ok", "topics": ["t"] * 31}, "topics")],
)  # fmt: skip
def test_create_subject_validation(client: TestClient, db: FakeDB, body: dict[str, Any], field: str) -> None:
    r = client.post("/api/v1/subjects", json=body, headers=A)
    assert r.status_code == 422 and r.json()["error"]["details"]["fields"][0]["field"] == field
    assert db.called("create_subject_with_topics") == []


def test_duplicate_subject_name_is_422(client: TestClient, db: FakeDB) -> None:
    db.responses["create_subject_with_topics"] = db_error("23505")
    r = client.post("/api/v1/subjects", json={"name": "algorithms"}, headers=A)
    assert r.status_code == 422 and r.json()["error"]["details"]["fields"][0]["field"] == "name"


def test_other_database_errors_are_not_disguised(client: TestClient, db: FakeDB) -> None:
    db.responses["create_subject_with_topics"] = db_error("XX000")
    assert client.post("/api/v1/subjects", json={"name": "x"}, headers=A).status_code == 500


def test_subject_soft_limit(client: TestClient, db: FakeDB) -> None:
    db.tables["subjects"] = [{"user_id": USER_A, "name": f"s{i}"} for i in range(20)] + [
        {"user_id": USER_B, "name": "x"}
    ]
    r = client.post("/api/v1/subjects", json={"name": "one more"}, headers=A)
    assert r.status_code == 422 and r.json()["error"]["details"]["limit"] == 20
    assert client.post("/api/v1/subjects", json={"name": "fine"}, headers=B).status_code == 201  # B has only one


def test_rename_subject(client: TestClient) -> None:
    sid = create_subject(client, topics=["Sorting"])["id"]
    r = client.patch(f"/api/v1/subjects/{sid}", json={"name": " Data structures "}, headers=A)
    assert r.status_code == 200 and r.json()["name"] == "Data structures" and r.json()["topics"][0]["name"] == "Sorting"


def test_rename_to_an_existing_name_is_422(client: TestClient, db: FakeDB) -> None:
    sid = create_subject(client)["id"]
    db.raise_on[("subjects", "update")] = db_error("23505")
    assert client.patch(f"/api/v1/subjects/{sid}", json={"name": "Other"}, headers=A).status_code == 422


def test_delete_subject_removes_it_and_keeps_reminders_untouched(client: TestClient, db: FakeDB) -> None:
    sid = create_subject(client)["id"]
    db.tables["reminders"] = [{"id": "r1", "user_id": USER_A, "subject_id": sid}]
    assert client.delete(f"/api/v1/subjects/{sid}", headers=A).status_code == 204
    assert db.tables["subjects"] == [] and len(db.tables["reminders"]) == 1  # the FK nulls subject_id (supabase test)


# -------------------------------------------------------------------- topics
def test_topic_lifecycle(client: TestClient) -> None:
    sid = create_subject(client)["id"]
    r = client.post(f"/api/v1/subjects/{sid}/topics", json={"name": " Sorting "}, headers=A)
    assert r.status_code == 201 and r.json()["name"] == "Sorting" and r.json()["status"] == "not_started"
    tid = r.json()["id"]
    r = client.patch(f"/api/v1/subjects/{sid}/topics/{tid}", json={"name": "Quicksort"}, headers=A)
    assert r.status_code == 200 and r.json()["name"] == "Quicksort" and r.json()["subject_id"] == sid
    assert client.delete(f"/api/v1/subjects/{sid}/topics/{tid}", headers=A).status_code == 204
    assert client.delete(f"/api/v1/subjects/{sid}/topics/{tid}", headers=A).status_code == 404


def test_topic_soft_limit_and_duplicates(client: TestClient, db: FakeDB) -> None:
    sid = create_subject(client, topics=[f"t{i}" for i in range(30)])["id"]
    r = client.post(f"/api/v1/subjects/{sid}/topics", json={"name": "t31"}, headers=A)
    assert r.status_code == 422 and r.json()["error"]["details"]["limit"] == 30
    sid2 = create_subject(client, name="Other")["id"]
    db.raise_on[("subject_topics", "insert")] = db_error("23505")
    assert client.post(f"/api/v1/subjects/{sid2}/topics", json={"name": "same"}, headers=A).status_code == 422


# ----------------------------------------------------------------- reminders
def reminder(**over: Any) -> dict[str, Any]:
    return {
        "type": "exam",
        "title": "Final exam",
        "assigned_date": "2026-12-01",
        "deadline": "2026-12-15",
        "subject_id": None,
    } | over


def test_create_reminder(client: TestClient) -> None:
    sid = create_subject(client)["id"]
    r = client.post("/api/v1/reminders", json=reminder(title="  Final ", subject_id=sid), headers=A)
    assert r.status_code == 201
    body = r.json()
    assert (
        body["title"] == "Final"
        and body["subject_id"] == sid
        and body["completed"] is False
        and body["deadline"] == "2026-12-15"
    )


def test_reminder_without_a_subject_is_allowed(client: TestClient) -> None:
    assert client.post("/api/v1/reminders", json=reminder(), headers=A).json()["subject_id"] is None


@pytest.mark.parametrize(
    ("over", "field"),
    [({"deadline": "2026-11-30"}, "deadline"), ({"title": "   "}, "title"), ({"title": "x" * 121}, "title"),
     ({"type": "party"}, "type"), ({"subject_id": "nope"}, "subject_id")],
)  # fmt: skip
def test_reminder_validation(client: TestClient, over: dict[str, Any], field: str) -> None:
    r = client.post("/api/v1/reminders", json=reminder(**over), headers=A)
    fields = r.json()["error"]["details"]["fields"]
    assert r.status_code == 422 and any(field in f["field"] or field in f["message"] for f in fields)


def test_deadline_equal_to_the_assigned_date_is_fine(client: TestClient) -> None:
    assert client.post("/api/v1/reminders", json=reminder(deadline="2026-12-01"), headers=A).status_code == 201


def test_reminder_soft_limit(client: TestClient, db: FakeDB) -> None:
    db.tables["reminders"] = [{"user_id": USER_A} for _ in range(200)]
    r = client.post("/api/v1/reminders", json=reminder(), headers=A)
    assert r.status_code == 422 and r.json()["error"]["details"]["limit"] == 200


def test_update_reminder_checks_the_merged_dates(client: TestClient) -> None:
    rid = client.post("/api/v1/reminders", json=reminder(), headers=A).json()["id"]
    assert client.patch(f"/api/v1/reminders/{rid}", json={"deadline": "2026-11-01"}, headers=A).status_code == 422
    assert client.patch(f"/api/v1/reminders/{rid}", json={"assigned_date": "2026-12-20"}, headers=A).status_code == 422
    r = client.patch(
        f"/api/v1/reminders/{rid}",
        json={"assigned_date": "2026-12-02", "deadline": "2026-12-03", "completed": True},
        headers=A,
    )
    assert r.status_code == 200 and r.json()["completed"] is True and r.json()["deadline"] == "2026-12-03"


def test_update_reminder_can_clear_the_subject_but_not_null_other_fields(client: TestClient) -> None:
    sid = create_subject(client)["id"]
    rid = client.post("/api/v1/reminders", json=reminder(subject_id=sid), headers=A).json()["id"]
    assert client.patch(f"/api/v1/reminders/{rid}", json={"subject_id": None}, headers=A).json()["subject_id"] is None
    assert client.patch(f"/api/v1/reminders/{rid}", json={"title": None}, headers=A).status_code == 422
    assert client.patch(f"/api/v1/reminders/{rid}", json={}, headers=A).status_code == 422


# ------------------------------------------------------ one user never sees another's data
def test_cross_user_access_is_404_everywhere(client: TestClient, db: FakeDB) -> None:
    sid = create_subject(client, topics=["Sorting"])["id"]
    tid = db.tables["subject_topics"][0]["id"]
    rid = client.post("/api/v1/reminders", json=reminder(), headers=A).json()["id"]
    calls = [
        ("patch", f"/api/v1/subjects/{sid}", {"name": "Hijack"}),
        ("delete", f"/api/v1/subjects/{sid}", None),
        ("post", f"/api/v1/subjects/{sid}/topics", {"name": "Injected"}),
        ("patch", f"/api/v1/subjects/{sid}/topics/{tid}", {"name": "Hijack"}),
        ("delete", f"/api/v1/subjects/{sid}/topics/{tid}", None),
        ("patch", f"/api/v1/reminders/{rid}", {"title": "Hijack"}),
        ("delete", f"/api/v1/reminders/{rid}", None),
    ]
    for method, path, body in calls:
        r = client.request(method, path, json=body, headers=B)
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found", (method, path)
    # nothing of A's changed
    assert db.tables["subjects"][0]["name"] == "Algorithms" and len(db.tables["subject_topics"]) == 1
    assert db.tables["reminders"][0]["title"] == "Final exam"


def test_a_reminder_cannot_point_at_another_users_subject(client: TestClient) -> None:
    sid = create_subject(client)["id"]
    assert client.post("/api/v1/reminders", json=reminder(subject_id=sid), headers=B).status_code == 404
    rid = client.post("/api/v1/reminders", json=reminder(), headers=B).json()["id"]
    assert client.patch(f"/api/v1/reminders/{rid}", json={"subject_id": sid}, headers=B).status_code == 404


def test_unknown_ids_are_404_and_malformed_ids_are_422(client: TestClient) -> None:
    assert client.delete(f"/api/v1/subjects/{MISSING}", headers=A).status_code == 404
    assert client.delete("/api/v1/subjects/not-a-uuid", headers=A).status_code == 422


def test_user_id_in_a_body_is_refused(client: TestClient) -> None:
    for path, body in (
        ("/api/v1/subjects", {"name": "x", "user_id": USER_B}),
        ("/api/v1/reminders", reminder(user_id=USER_B)),
    ):
        assert client.post(path, json=body, headers=A).status_code == 422


def test_every_dashboard_route_needs_a_session(client: TestClient) -> None:
    for method, path in (("post", "/api/v1/subjects"), ("patch", f"/api/v1/subjects/{MISSING}"), ("delete", f"/api/v1/subjects/{MISSING}"),
                         ("post", f"/api/v1/subjects/{MISSING}/topics"), ("post", "/api/v1/reminders"), ("delete", f"/api/v1/reminders/{MISSING}")):  # fmt: skip
        assert client.request(method, path, json={}).status_code == 401, path


def test_every_query_is_scoped_to_the_caller(client: TestClient, db: FakeDB) -> None:
    sid = create_subject(client, topics=["T"])["id"]
    client.post("/api/v1/reminders", json=reminder(subject_id=sid), headers=A)
    client.delete(f"/api/v1/subjects/{sid}", headers=A)
    for table, op, filters, _ in db.queries:
        if table in {"subjects", "subject_topics", "reminders"}:
            assert any(f[0] == "user_id" and f[2] == USER_A for f in filters) or op == "insert", (table, op, filters)
