"""Run and Submit pipelines: authorise, validate, replay, charge, act, refund, record (TD 4.2; PRD SBX-4..11, 17, 24)."""

import json
from datetime import UTC, datetime

import pytest

from app.errors import AppError
from app.schemas.sandbox import RunRequest, SubmitRequest
from app.services import practice_submit as ps
from tests.practice.fakes import (
    ACT,
    CFG,
    COURSE,
    GOOD,
    KEY,
    KEY2,
    OTHER,
    SECRETS,
    SESSION,
    SOURCE,
    USER,
    FakeEvents,
    FakeSandbox,
    course_tables,
    harness,
    new_db,
    task_row,
)

CODING_KEYS = {
    "passed",
    "passed_tests",
    "total_tests",
    "visible_passed",
    "visible_total",
    "hidden_passed",
    "hidden_total",
    "language",
    "difficulty",
    "topic",
    "attempt_number",
    "active_seconds",
    "hint_level",
    "solution_viewed",
    "shortcut",
    "source",
}


def setup(monkeypatch, *outcomes, tables=None, points=None, **db_kw):
    sbx, ev = FakeSandbox(*outcomes), FakeEvents(points)
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", ev.record)
    db = new_db(tables if tables is not None else {"ephemeral_sessions": [task_row()]}, **db_kw)
    return db, sbx, ev


def run_body(**kw) -> RunRequest:
    return RunRequest(**{"task_id": SESSION, "language": "python", "source": SOURCE, **kw})


def submit_body(**kw) -> SubmitRequest:
    return SubmitRequest(**{"task_id": SESSION, "language": "python", "source": SOURCE, **kw})


def charged(db, activity: str) -> list[dict]:
    return [i for c in db.called("consume_quotas") for i in c["p_items"] if i["activity"] == activity]


# ---- run -------------------------------------------------------------------------------------------------
async def test_run_uses_only_the_visible_tests_and_charges_the_run_allowance(monkeypatch):
    db, sbx, ev = setup(monkeypatch, harness(GOOD[:3]))
    result = await ps.run_task(db, CFG, USER, run_body())
    assert sbx.calls[0]["inputs"] == ["1", "2", "3"] and sbx.calls[0]["source"] == SOURCE
    assert (result.verdict, result.passed, result.total, result.compile_error) == ("passed", 3, 3, None)
    assert [(c.index, c.visible, c.input, c.expected, c.actual) for c in result.tests] == [
        (0, True, "1", "2", "2"),
        (1, True, "2", "4", "4"),
        (2, True, "3", "6", "6"),
    ]
    items = charged(db, "run")
    assert [(i["limit"], i["n"]) for i in items] == [(60, 1), (200, 1), (10, 1)]  # daily, weekly, per minute
    assert {i["owner"] for i in items} == {USER} and db.called("refund_quota") == [] and ev.calls == []


async def test_run_shows_failures_of_visible_tests_with_trimmed_messages(monkeypatch):
    out = harness(["2", "5", ""], stderr="")
    out["results"][2].update(status="runtime_error", stderr='File "/work/abc123/main.py", line 2\nValueError: x')
    db, _, _ = setup(monkeypatch, out)
    result = await ps.run_task(db, CFG, USER, run_body())
    assert (result.verdict, result.passed, result.total) == ("runtime_error", 1, 3)
    assert [c.verdict for c in result.tests] == ["passed", "wrong_answer", "runtime_error"]
    assert result.tests[1].actual == "5" and result.tests[1].expected == "4"
    assert result.tests[2].message == 'File "main.py", line 2\nValueError: x'  # no host path


async def test_a_compile_error_is_a_normal_result_that_is_not_refunded(monkeypatch):
    out = {"compile": {"ok": False, "output": "/work/ab/main.cpp:3:5: error: expected ';'"}, "results": []}
    db, _, _ = setup(monkeypatch, out)
    result = await ps.run_task(db, CFG, USER, run_body())
    assert result.verdict == "compilation_error" and result.compile_error == "main.cpp:3:5: error: expected ';'"
    assert (result.passed, result.total) == (0, 3) and db.called("refund_quota") == []


async def test_a_platform_failure_is_not_a_verdict_and_gives_the_allowance_back(monkeypatch):
    down = AppError(503, "sandbox_unavailable", "Code execution is temporarily unavailable.")
    db, _, _ = setup(monkeypatch, down)
    with pytest.raises(AppError) as e:
        await ps.run_task(db, CFG, USER, run_body())
    assert (e.value.status, e.value.code) == (503, "sandbox_unavailable")
    assert len(db.called("refund_quota")) == 3 and {p["p_activity"] for p in db.called("refund_quota")} == {"run"}


async def test_incomplete_harness_results_never_become_a_pass(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD[:2]))  # two results for three tests
    with pytest.raises(AppError) as e:
        await ps.run_task(db, CFG, USER, run_body())
    assert (e.value.status, e.value.code) == (502, "sandbox_error") and len(db.called("refund_quota")) == 3


async def test_run_validates_and_authorises_before_charging(monkeypatch):
    db, sbx, _ = setup(monkeypatch)
    cases = [
        (run_body(language="cpp"), 422, "unsupported_language"),
        (run_body(source="   \n"), 422, "validation_error"),
        (run_body(source="é" * 60_000), 422, "validation_error"),  # 120 KB in bytes, 60,000 characters
        (run_body(task_id="99999999-9999-9999-9999-999999999999"), 404, "not_found"),
        (run_body(task_id="nope"), 404, "not_found"),
    ]
    for body, status, code in cases:
        with pytest.raises(AppError) as e:
            await ps.run_task(db, CFG, USER, body)
        assert (e.value.status, e.value.code) == (status, code)
    assert db.called("consume_quotas") == [] and sbx.calls == []


async def test_another_users_task_is_a_404_and_nothing_runs(monkeypatch):
    db, sbx, _ = setup(monkeypatch, tables={"ephemeral_sessions": [task_row(user=OTHER)]})
    with pytest.raises(AppError) as e:
        await ps.run_task(db, CFG, USER, run_body())
    assert e.value.status == 404 and sbx.calls == [] and db.called("consume_quotas") == []


async def test_a_full_counter_stops_run_before_any_work(monkeypatch):
    db, sbx, _ = setup(monkeypatch, quota_full="run:m:2026-11-28T10:00")
    with pytest.raises(AppError) as e:
        await ps.run_task(db, CFG, USER, run_body())
    assert (e.value.status, e.value.code) == (429, "limit_reached") and e.value.details["activity"] == "run"
    assert sbx.calls == []


async def test_run_keeps_the_session_alive(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD[:3]))
    before = db.tables["ephemeral_sessions"][0]["last_activity_at"]
    await ps.run_task(db, CFG, USER, run_body())
    assert db.tables["ephemeral_sessions"][0]["last_activity_at"] > before


# ---- submit ----------------------------------------------------------------------------------------------
async def test_submit_runs_all_tests_and_shows_hidden_ones_only_as_a_verdict(monkeypatch):
    db, sbx, _ = setup(monkeypatch, harness(["2", "4", "6", "wrong", "HIDDEN-OUT-2"]))
    result = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert sbx.calls[0]["inputs"] == ["1", "2", "3", "HIDDEN-IN-1", "HIDDEN-IN-2"]
    assert (result.verdict, result.passed, result.total, result.review_pending) == ("wrong_answer", 4, 5, True)
    assert result.submission_number == 1 and result.attempt_id and result.compile_error is None
    hidden = result.tests[3]
    assert (hidden.visible, hidden.verdict, hidden.input, hidden.expected, hidden.actual) == (
        False,
        "wrong_answer",
        None,
        None,
        None,
    )
    assert hidden.message == "Wrong answer on a hidden test." and result.tests[4].message is None
    assert [c.visible for c in result.tests] == [True, True, True, False, False]
    assert not any(secret in json.dumps(result.model_dump()) for secret in SECRETS)


async def test_hidden_test_error_text_never_reaches_the_client(monkeypatch):
    out = harness(["2", "4", "6", "", ""], stderr="")
    for r in out["results"][3:]:
        r.update(status="runtime_error", stderr="ValueError: invalid literal for int(): 'HIDDEN-IN-1'")
    db, _, _ = setup(monkeypatch, out)
    result = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert result.verdict == "runtime_error" and result.tests[3].message == "Your program crashed on a hidden test."
    assert "HIDDEN-IN" not in json.dumps(result.model_dump())


async def test_submit_stores_the_snapshot_and_the_attempt_in_one_call(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD))
    result = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    (p,) = db.called("record_code_submission")
    assert (p["p_user"], p["p_session"], p["p_activity"], p["p_attempt"]) == (USER, SESSION, None, result.attempt_id)
    assert (p["p_number"], p["p_idempotency_key"], p["p_language"], p["p_source"]) == (1, KEY, "python", SOURCE)
    assert (p["p_total"], p["p_correct"], p["p_passed"]) == (5, 5, True)
    assert len(p["p_source_hash"]) == 64 and p["p_request_hash"] == ps.request_hash(SESSION, "python", SOURCE)
    assert p["p_result"]["attempt_id"] == result.attempt_id and p["p_result"]["submission_number"] == 1
    assert not any(
        secret in json.dumps(p["p_result"]) for secret in SECRETS
    )  # the stored result holds no secret either


async def test_submit_charges_the_submit_allowance_per_user_and_per_minute(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD))
    await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert [(i["limit"], i["n"]) for i in charged(db, "submit")] == [(25, 1), (80, 1), (6, 1)]


async def test_the_events_have_the_agreed_payload_and_one_idempotency_key_each(monkeypatch):
    db, _, ev = setup(monkeypatch, harness(GOOD), points={"coding_submitted": 1, "coding_first_pass": 5})
    result = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    sub, first = ev.of("coding_submitted")[0], ev.of("coding_first_pass")[0]
    assert (sub["ref_key"], sub["idempotency_key"], sub["course_id"], sub["activity_id"]) == (
        f"task:{SESSION}",
        KEY,
        None,
        None,
    )
    assert (first["ref_key"], first["idempotency_key"]) == (f"task:{SESSION}", f"{KEY}:first_pass")
    assert set(sub["payload"]) == CODING_KEYS and sub["payload"] == first["payload"]
    p = sub["payload"]
    assert (p["passed"], p["passed_tests"], p["total_tests"], p["visible_passed"], p["visible_total"]) == (
        True,
        5,
        5,
        3,
        3,
    )
    assert (p["hidden_passed"], p["hidden_total"], p["language"], p["difficulty"], p["topic"]) == (
        2,
        2,
        "python",
        "beginner",
        "io",
    )
    assert (p["attempt_number"], p["hint_level"], p["solution_viewed"], p["shortcut"], p["source"]) == (
        1,
        0,
        False,
        False,
        "standalone",
    )
    assert 590 <= p["active_seconds"] <= 610  # since the session's previous use, 600 s ago
    assert result.points_awarded == 6  # both events count
    assert "print" not in json.dumps(p)  # the payload holds no code


async def test_first_pass_is_recorded_only_for_the_first_pass(monkeypatch):
    db, _, ev = setup(monkeypatch, harness(["x"] * 5), harness(GOOD), harness(GOOD))
    await ps.submit_task(db, CFG, USER, submit_body(source="print(0)\n"), KEY)
    assert ev.of("coding_first_pass") == [] and ev.of("coding_submitted")[0]["payload"]["passed"] is False
    await ps.submit_task(db, CFG, USER, submit_body(), KEY2)
    assert len(ev.of("coding_first_pass")) == 1 and ev.of("coding_submitted")[1]["payload"]["attempt_number"] == 2
    await ps.submit_task(
        db, CFG, USER, submit_body(source=SOURCE + "# again\n"), "cccccccc-cccc-cccc-cccc-cccccccccccc"
    )
    assert len(ev.of("coding_first_pass")) == 1 and len(ev.of("coding_submitted")) == 3


async def test_hint_use_is_recorded_as_aggregate_metadata_only(monkeypatch):
    db, _, ev = setup(monkeypatch, harness(GOOD), harness(GOOD))
    db.tables["task_state"] = [
        {
            "user_id": USER,
            "session_id": SESSION,
            "hint_level": 4,
            "solution_viewed": False,
            "submissions": 0,
            "first_passed": False,
        }
    ]
    await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    p = ev.of("coding_submitted")[0]["payload"]
    assert (p["hint_level"], p["solution_viewed"], p["shortcut"]) == (4, False, True)
    db.tables["task_state"][0].update(hint_level=0, solution_viewed=True)
    await ps.submit_task(db, CFG, USER, submit_body(source=SOURCE + "#\n"), KEY2)
    q = ev.of("coding_submitted")[1]["payload"]
    assert (q["hint_level"], q["solution_viewed"], q["shortcut"]) == (
        0,
        True,
        True,
    )  # viewing the solution is a shortcut
    assert all("text" not in k for k in p)  # no hint text, only the level


async def test_a_replay_costs_nothing_and_returns_the_first_result(monkeypatch):
    db, sbx, ev = setup(monkeypatch, harness(GOOD))
    first = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    consumed, events_before = len(db.called("consume_quotas")), len(ev.calls)
    again = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert again == first and len(sbx.calls) == 1 and len(db.called("consume_quotas")) == consumed
    assert len(ev.calls) == events_before and len(db.called("record_code_submission")) == 1


async def test_the_same_key_with_other_code_is_a_conflict(monkeypatch):
    db, sbx, _ = setup(monkeypatch, harness(GOOD))
    await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    consumed = len(db.called("consume_quotas"))
    with pytest.raises(AppError) as e:
        await ps.submit_task(db, CFG, USER, submit_body(source="print(1)\n"), KEY)
    assert (e.value.status, e.value.code) == (409, "idempotency_conflict")
    assert len(sbx.calls) == 1 and len(db.called("consume_quotas")) == consumed


async def test_a_concurrent_request_with_the_same_key_is_refunded_and_returns_the_stored_result(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD), race=True)
    result = await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert (
        result.submission_number == 1 and len(db.called("refund_quota")) == 3
    )  # the charge for the duplicate goes back


async def test_a_failed_submit_refunds_and_records_nothing(monkeypatch):
    down = AppError(503, "sandbox_unavailable", "Code execution is temporarily unavailable.")
    db, _, ev = setup(monkeypatch, down)
    with pytest.raises(AppError):
        await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert len(db.called("refund_quota")) == 3 and {p["p_activity"] for p in db.called("refund_quota")} == {"submit"}
    assert ev.calls == [] and db.called("record_code_submission") == []


async def test_a_database_failure_after_the_run_also_refunds(monkeypatch):
    db, _, _ = setup(monkeypatch, harness(GOOD))
    db.rpcs["record_code_submission"] = lambda p: (_ for _ in ()).throw(RuntimeError("number_conflict"))
    with pytest.raises(AppError) as e:
        await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert (e.value.status, e.value.code) == (409, "job_in_progress") and len(db.called("refund_quota")) == 3


async def test_a_key_that_is_not_a_uuid_is_refused_first(monkeypatch):
    db, sbx, _ = setup(monkeypatch)
    for bad in ("", "abc", "12345"):
        with pytest.raises(AppError) as e:
            await ps.submit_task(db, CFG, USER, submit_body(), bad)
        assert (e.value.status, e.value.code) == (422, "validation_error")
    assert db.calls == [] and sbx.calls == []


async def test_submit_validates_the_source_before_charging(monkeypatch):
    db, _, _ = setup(monkeypatch)
    for body in (submit_body(source=" \n "), submit_body(language="java")):
        with pytest.raises(AppError):
            await ps.submit_task(db, CFG, USER, body, KEY)
    assert db.called("consume_quotas") == []


async def test_a_course_task_works_through_the_same_function(monkeypatch):
    db, sbx, ev = setup(monkeypatch, harness(GOOD), tables=course_tables())
    result = await ps.submit_task(db, CFG, USER, submit_body(task_id=ACT), KEY)
    assert result.verdict == "passed" and len(sbx.calls[0]["inputs"]) == 5
    (p,) = db.called("record_code_submission")
    assert (p["p_session"], p["p_activity"]) == (None, ACT)
    sub = ev.of("coding_submitted")[0]
    assert (sub["ref_key"], sub["course_id"], sub["activity_id"]) == (f"course-code:{ACT}", COURSE, ACT)
    assert (
        sub["payload"]["source"] == "course"
        and sub["payload"]["difficulty"] is None
        and sub["payload"]["topic"] is None
    )
    assert sub["payload"]["active_seconds"] == 0  # no previous use is known for a course task yet


async def test_active_time_is_capped_and_never_negative(monkeypatch):
    db, _, ev = setup(monkeypatch, harness(GOOD), tables={"ephemeral_sessions": [task_row(idle=7200)]})
    await ps.submit_task(db, CFG, USER, submit_body(), KEY)
    assert ev.of("coding_submitted")[0]["payload"]["active_seconds"] == 1800
    assert ps._active_seconds(datetime.now(UTC), datetime.now(UTC).replace(year=2000), 1800) == 0
    assert ps._active_seconds(None, datetime.now(UTC), 1800) == 0


def test_reflection_prompts_depend_on_the_outcome_and_never_give_a_hint():
    assert "key idea" in ps.reflection_prompt("passed", 1)
    assert ps.reflection_prompt("environment_error", 1) is None
    assert "tried so far" in ps.reflection_prompt("wrong_answer", 3)
    assert "error comes from" in ps.reflection_prompt("compilation_error", 1)
    assert "which input" in ps.reflection_prompt("wrong_answer", 1).lower()
    assert ps.reflection_prompt("timeout", 1) is not None


def test_the_request_hash_binds_task_language_and_code():
    base = ps.request_hash("t", "python", "x")
    assert base == ps.request_hash("t", "python", "x")
    assert (
        len(
            {
                base,
                ps.request_hash("u", "python", "x"),
                ps.request_hash("t", "java", "x"),
                ps.request_hash("t", "python", "y"),
            }
        )
        == 4
    )
    assert ps.idempotency_uuid(KEY.upper()) == KEY  # normalised
