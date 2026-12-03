"""Hints, solution and review: grounded on the stored snapshot, never on secrets (PRD SBX-8, 21..25, AI-2, AI-5)."""

import pytest

from app.ai_schemas.task import GenHint
from app.errors import AppError
from app.schemas.sandbox import HintRequest, SolutionRequest, SubmitRequest
from app.services import practice_feedback as pf
from app.services import practice_submit as ps
from tests.practice.fakes import (
    ACT,
    CFG,
    GOOD,
    KEY,
    OTHER,
    SESSION,
    SOURCE,
    USER,
    FakeEvents,
    FakeSandbox,
    FakeStreamAi,
    course_tables,
    harness,
    new_db,
    parse_sse,
    task_row,
)

REFERENCE = "REF-SECRET\nprint(int(input()) * 2)\n"


@pytest.fixture
def entered(monkeypatch):
    """Replace gemini_slot in practice_feedback; the list gets one entry per slot entered."""
    from contextlib import asynccontextmanager

    log: list[str] = []

    @asynccontextmanager
    async def open_slot(db, user_id):
        log.append(user_id)
        yield

    monkeypatch.setattr(pf, "gemini_slot", open_slot)
    return log


def hint_ai(*texts) -> FakeStreamAi:
    return FakeStreamAi(hints=[t if isinstance(t, Exception) else GenHint(text=t) for t in texts])


def db_for(**kw):
    return new_db(kw.pop("tables", {"ephemeral_sessions": [task_row()]}), **kw)


def gemini_items(db) -> list[dict]:
    return [i for c in db.called("consume_quotas") for i in c["p_items"]]


# ---- hints -----------------------------------------------------------------------------------------------
async def test_the_first_hint_is_grounded_on_the_statement_and_charges_only_the_backstop(entered):
    db, ai = db_for(), hint_ai("Think about what multiplying by two means.")
    hint = await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    assert (hint.level, hint.text, hint.next_level) == (1, "Think about what multiplying by two means.", 2)
    (call,) = ai.json_calls
    assert call["schema"] is GenHint and call["max_output_tokens"] == 512
    assert "Print twice the number." in call["prompt"] and "has not submitted yet" in call["prompt"]
    assert "Level 1" in call["prompt"] and "REF-SECRET" not in call["prompt"] and "HIDDEN" not in call["prompt"]
    items = gemini_items(db)
    assert [(i["activity"], i["owner"], i["limit"]) for i in items] == [
        ("gemini", USER, 400),
        ("gemini", "global", 800),
    ]
    assert entered == [USER]  # the Gemini call ran inside a slot
    (adv,) = db.called("advance_hint_level")
    assert (adv["p_user"], adv["p_session"], adv["p_activity"], adv["p_level"]) == (USER, SESSION, None, 1)


async def test_a_hint_after_a_submission_refers_to_the_latest_stored_snapshot(entered):
    rows = [
        {
            "user_id": USER,
            "session_id": SESSION,
            "number": 1,
            "language": "python",
            "source": "OLD-CODE",
            "result": {"verdict": "wrong_answer"},
        },
        {
            "user_id": USER,
            "session_id": SESSION,
            "number": 2,
            "language": "python",
            "source": "LATEST-CODE",
            "result": {"verdict": "timeout"},
        },
    ]
    db = db_for(tables={"ephemeral_sessions": [task_row()], "code_submissions": rows})
    ai = hint_ai("Look at the loop bounds.")
    await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    prompt = ai.json_calls[0]["prompt"]
    assert (
        "LATEST-CODE" in prompt
        and "OLD-CODE" not in prompt
        and "Submission number: 2" in prompt
        and "Verdict: timeout" in prompt
    )


async def test_hints_advance_one_level_at_a_time(entered):
    db, ai = db_for(), hint_ai("one", "two")
    with pytest.raises(AppError) as e:
        await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=3))
    assert (e.value.status, e.value.code) == (422, "validation_error")
    assert ai.json_calls == [] and db.called("consume_quotas") == []  # refused before charging or calling Gemini
    assert (await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))).next_level == 2
    assert (await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=2))).next_level == 3


async def test_a_lower_level_can_be_asked_again_and_level_four_has_no_next(entered):
    tables = {
        "ephemeral_sessions": [task_row()],
        "task_state": [
            {
                "user_id": USER,
                "session_id": SESSION,
                "hint_level": 4,
                "solution_viewed": False,
                "submissions": 0,
                "first_passed": False,
            }
        ],
    }
    db, ai = db_for(tables=tables), hint_ai("again", "four")
    again = await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=2))
    assert (again.level, again.next_level) == (2, None) and tables["task_state"][0]["hint_level"] == 4
    assert (await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=4))).next_level is None


async def test_a_hint_that_gives_the_solution_away_is_refused_and_refunded(entered):
    db, ai = db_for(), hint_ai("Just use:\nREF-SECRET\nprint(int(input()) * 2)\n")
    with pytest.raises(AppError) as e:
        await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    assert (e.value.status, e.value.code) == (502, "ai_invalid_output")
    assert len(db.called("refund_quota")) == 2 and db.called("advance_hint_level") == []  # the level is not used up


async def test_a_failing_gemini_call_refunds_and_keeps_the_level(entered):
    db = db_for()
    with pytest.raises(AppError) as e:
        await pf.give_hint(
            db, CFG, hint_ai(AppError(503, "ai_busy", "busy")), USER, HintRequest(task_id=SESSION, level=1)
        )
    assert e.value.code == "ai_busy" and len(db.called("refund_quota")) == 2 and db.called("advance_hint_level") == []


async def test_hint_for_a_foreign_task_is_a_404_before_anything_else(entered):
    db, ai = db_for(tables={"ephemeral_sessions": [task_row(user=OTHER)]}), hint_ai("x")
    with pytest.raises(AppError) as e:
        await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    assert e.value.status == 404 and ai.json_calls == [] and db.called("consume_quotas") == []


async def test_a_full_backstop_stops_the_hint(entered):
    db, ai = db_for(quota_full="gemini:p:2026-11-28"), hint_ai("x")
    with pytest.raises(AppError) as e:
        await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=SESSION, level=1))
    assert (e.value.status, e.value.code) == (429, "limit_reached") and ai.json_calls == []


async def test_a_course_task_hint_uses_the_activity(entered):
    db, ai = db_for(tables=course_tables()), hint_ai("A concept.")
    await pf.give_hint(db, CFG, ai, USER, HintRequest(task_id=ACT, level=1))
    (adv,) = db.called("advance_hint_level")
    assert (adv["p_session"], adv["p_activity"]) == (None, ACT)


# ---- solution --------------------------------------------------------------------------------------------
async def test_the_solution_needs_an_explicit_confirmation():
    db = db_for()
    with pytest.raises(AppError) as e:
        await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=False))
    assert (e.value.status, e.value.code) == (422, "validation_error") and db.called("mark_solution_viewed") == []


async def test_a_confirmed_solution_is_returned_and_the_task_is_flagged():
    db = db_for()
    view = await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=True))
    assert (view.language, view.code) == ("python", REFERENCE) and view.explanation
    (p,) = db.called("mark_solution_viewed")
    assert (p["p_user"], p["p_session"], p["p_activity"]) == (USER, SESSION, None)
    assert db.tables["task_state"][0]["solution_viewed"] is True


async def test_the_solution_of_a_foreign_task_is_a_404():
    db = db_for(tables={"ephemeral_sessions": [task_row(user=OTHER)]})
    with pytest.raises(AppError) as e:
        await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=True))
    assert e.value.status == 404 and db.called("mark_solution_viewed") == []


async def test_a_submission_after_viewing_the_solution_is_flagged_as_a_shortcut(monkeypatch):
    sbx, ev = FakeSandbox(harness(GOOD)), FakeEvents()
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", ev.record)
    db = db_for()
    await pf.give_solution(db, USER, SolutionRequest(task_id=SESSION, confirm=True))
    await ps.submit_task(db, CFG, USER, SubmitRequest(task_id=SESSION, language="python", source=SOURCE), KEY)
    payload = ev.of("coding_submitted")[0]["payload"]
    assert (payload["solution_viewed"], payload["shortcut"], payload["passed"]) == (True, True, True)  # SBX-22


# ---- review ----------------------------------------------------------------------------------------------
async def submitted(monkeypatch, db, source=SOURCE, outputs=None, key=KEY):
    sbx = FakeSandbox(harness(outputs or ["2", "4", "6", "wrong", "HIDDEN-OUT-2"]))
    monkeypatch.setattr(ps.sandbox, "run_tests", sbx.run_tests)
    monkeypatch.setattr(ps.events, "record", FakeEvents().record)
    return await ps.submit_task(
        db, CFG, USER, SubmitRequest(task_id=SESSION, language="python", source=source), key
    ), sbx


async def test_the_review_prompt_uses_the_stored_snapshot_and_counts_only(monkeypatch):
    db = db_for()
    result, _ = await submitted(monkeypatch, db, source="print(2 * int(input()))  # SNAPSHOT-CODE\n")
    prompt = await pf.prepare_review(db, USER, result.attempt_id)
    assert "SNAPSHOT-CODE" in prompt and "Submission number: 1" in prompt and "Overall verdict: wrong_answer" in prompt
    assert "Tests passed: 4 of 5" in prompt and "case 1: passed, case 2: passed, case 3: passed" in prompt
    assert "Hidden tests failed: 1" in prompt and "Print twice the number." in prompt
    assert not any(s in prompt for s in ("REF-SECRET", "HIDDEN-IN", "HIDDEN-OUT"))


async def test_a_later_edit_does_not_change_the_review_of_an_earlier_submission(monkeypatch):
    db = db_for()
    first, _ = await submitted(monkeypatch, db, source="# FIRST-VERSION\nprint(1)\n")
    await submitted(monkeypatch, db, source="# SECOND-VERSION\nprint(2)\n", key="cccccccc-cccc-cccc-cccc-cccccccccccc")
    prompt = await pf.prepare_review(db, USER, first.attempt_id)
    assert "FIRST-VERSION" in prompt and "SECOND-VERSION" not in prompt and "Submission number: 1" in prompt


async def test_a_foreign_or_unknown_attempt_is_a_404(monkeypatch):
    db = db_for()
    result, _ = await submitted(monkeypatch, db)
    for attempt in ("99999999-9999-9999-9999-999999999999", "nope", ""):
        with pytest.raises(AppError) as e:
            await pf.prepare_review(db, USER, attempt)
        assert e.value.status == 404
    with pytest.raises(AppError) as e2:
        await pf.prepare_review(db, OTHER, result.attempt_id)
    assert (e2.value.status, e2.value.details) == (404, {})


async def test_the_review_of_a_replaced_task_is_gone(monkeypatch):
    db = db_for()
    result, _ = await submitted(monkeypatch, db)
    db.tables["ephemeral_sessions"][0]["status"] = "replaced"
    with pytest.raises(AppError) as e:
        await pf.prepare_review(db, USER, result.attempt_id)
    assert (e.value.status, e.value.details) == (404, {"reason": "replaced"})


async def collect(gen) -> list[tuple[str, dict]]:
    return [parse_sse(chunk) async for chunk in gen]


async def test_the_review_streams_status_tokens_and_exactly_one_done(entered):
    db, ai = db_for(), FakeStreamAi(chunks=["## Overall assessment\n", "Looks fine."])
    items = [{"owner": USER, "window": "d:x", "activity": "gemini", "limit": 1, "n": 1}]
    events = await collect(pf.stream_review(db, ai, USER, "att-1", "PROMPT-TEXT", items))
    assert [e for e, _ in events] == ["status", "token", "token", "done"]
    assert events[0][1] == {"stage": "reviewing"} and events[1][1] == {"text": "## Overall assessment\n"}
    assert events[3][1]["attempt_id"] == "att-1" and events[3][1]["resources"] == [] and events[3][1]["usage"] == {}
    (call,) = ai.stream_calls
    assert "## Overall assessment" in call["system"] and call["max_output_tokens"] == 1024
    assert call["contents"][0].role == "user" and call["contents"][0].parts[0].text == "PROMPT-TEXT"
    assert db.called("refund_quota") == [] and entered == [USER]


async def test_a_failing_review_ends_with_one_error_refunds_and_keeps_what_was_streamed(entered):
    db = db_for()
    ai = FakeStreamAi(chunks=["Partial ", AppError(503, "ai_unavailable", "The AI is unavailable.")])
    items = [{"owner": USER, "window": "d:x", "activity": "gemini", "limit": 1, "n": 1}]
    events = await collect(pf.stream_review(db, ai, USER, "att-1", "P", items))
    assert [e for e, _ in events] == ["status", "token", "error"] and events[2][1]["code"] == "ai_unavailable"
    assert len(db.called("refund_quota")) == 1


async def test_an_empty_review_is_an_error_not_a_blank_success(entered):
    db = db_for()
    events = await collect(pf.stream_review(db, FakeStreamAi(chunks=[]), USER, "att-1", "P", []))
    assert [e for e, _ in events] == ["status", "error"] and events[1][1]["code"] == "ai_invalid_output"


async def test_retry_review_does_not_run_the_code_again(monkeypatch, entered):
    db = db_for()
    result, sbx = await submitted(monkeypatch, db)
    for chunks in ([AppError(503, "ai_unavailable", "down")], ["Fine."]):
        prompt = await pf.prepare_review(db, USER, result.attempt_id)
        events = await collect(pf.stream_review(db, FakeStreamAi(chunks=chunks), USER, result.attempt_id, prompt, []))
        assert events[-1][0] in ("error", "done")
    assert (
        len(sbx.calls) == 1 and len(db.tables["code_submissions"]) == 1
    )  # the stored result and snapshot are untouched


# ---- the leak check --------------------------------------------------------------------------------------
def test_reveals_solution_detects_the_whole_solution_ignoring_spacing():
    ref = "n = int(input())\nprint(n * 2)\nprint('done with it')\n"
    assert pf.reveals_solution("Here: n=int(input())  print(n*2)  print('done with it')", ref)
    assert pf.reveals_solution("```python\n" + ref + "```", ref)


def test_reveals_solution_detects_most_lines_but_allows_a_small_fragment():
    ref = "def solve(values):\n    total = sum(values)\n    best = max(values)\n    ratio = total / best\n    return round(ratio, 2)\n"
    assert pf.reveals_solution(
        "def solve(values):\n    total = sum(values)\n    best = max(values)\n    return round(ratio, 2)", ref
    )
    assert not pf.reveals_solution("Start with:\n    total = sum(values)\nthen think about the maximum.", ref)
    assert not pf.reveals_solution("Use a running total and compare with the maximum.", ref)


def test_a_tiny_reference_is_not_compared_as_a_whole():
    assert not pf.reveals_solution("print(1)", "print(1)")  # too short to tell a hint from the solution
