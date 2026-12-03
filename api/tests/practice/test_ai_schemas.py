"""Gemini output schemas: valid, invalid, and the semantic rules (TD 7.4, QZ-3, SBX-2)."""

import pytest
from pydantic import ValidationError

from app.ai_schemas.quiz import GenQuestion, GenQuiz, VerifyAnswer, VerifyQuiz
from app.ai_schemas.task import GenHint, GenTask


def question(**kw) -> dict:
    base = dict(
        prompt="What is `len([])`?",
        option_a="0",
        option_b="1",
        option_c="None",
        option_d="Error",
        correct="a",
        explanation="An empty list has no items.",
        topic="lists",
        qtype="recall",
        difficulty="beginner",
    )
    return {**base, **kw}


def test_question_is_valid_and_exposes_its_options_in_order():
    q = GenQuestion(**question())
    assert q.option_texts() == ["0", "1", "None", "Error"] and q.correct == "a"


def test_duplicate_options_are_rejected_ignoring_case_and_spacing():
    with pytest.raises(ValidationError):
        GenQuestion(**question(option_b=" 0 "))
    with pytest.raises(ValidationError):
        GenQuestion(**question(option_c="NONE", option_d="none"))


def test_question_fields_are_validated():
    for bad in ({"correct": "e"}, {"qtype": "trivia"}, {"difficulty": "hard"}, {"prompt": ""}, {"explanation": ""}):
        with pytest.raises(ValidationError):
            GenQuestion(**question(**bad))
    with pytest.raises(ValidationError):
        GenQuestion(**{k: v for k, v in question().items() if k != "correct"})


def test_quiz_needs_at_least_one_and_at_most_fifty_questions():
    with pytest.raises(ValidationError):
        GenQuiz(title="T", questions=[])
    assert len(GenQuiz(title="T", questions=[question()] * 50).questions) == 50
    with pytest.raises(ValidationError):
        GenQuiz(title="T", questions=[question()] * 51)


def test_verification_schema():
    v = VerifyQuiz(answers=[VerifyAnswer(number=1, best="a", defensible=["a"])])
    assert v.answers[0].issue == ""
    with pytest.raises(ValidationError):
        VerifyAnswer(number=0, best="a", defensible=["a"])
    with pytest.raises(ValidationError):
        VerifyAnswer(number=1, best="a", defensible=[])


def case(i: int, visible: bool, **kw) -> dict:
    return {"input": str(i), "expected": str(i * 2), "visible": visible, "compare": "exact", "tolerance": 0, **kw}


def task(tests: list[dict], **kw) -> dict:
    base = dict(
        title="Double",
        statement_md="Print twice the number.",
        language="python",
        starter_code="n = int(input())\n",
        tests=tests,
        reference_solution="print(int(input()) * 2)\n",
        topic="io",
        difficulty="beginner",
    )
    return {**base, **kw}


def five() -> list[dict]:
    return [case(1, True), case(2, True), case(3, True), case(0, False), case(9, False)]


def test_task_needs_three_visible_and_two_hidden():
    assert GenTask(**task(five())).language == "python"
    with pytest.raises(ValidationError):
        GenTask(**task([case(i, True) for i in range(5)]))  # five visible
    with pytest.raises(ValidationError):
        GenTask(**task([case(1, True), case(2, True), case(3, False), case(4, False), case(5, False)]))  # two visible
    with pytest.raises(ValidationError):
        GenTask(**task(five()[:4]))  # too few tests overall
    with pytest.raises(ValidationError):
        GenTask(**task(five() + [case(i, False) for i in range(5)]))  # more than eight


def test_task_fields_are_validated():
    with pytest.raises(ValidationError):
        GenTask(**task(five(), language="ruby"))
    with pytest.raises(ValidationError):
        GenTask(**task(five(), starter_code=""))
    with pytest.raises(ValidationError):
        GenTask(**task([{**t, "expected": ""} for t in five()]))
    with pytest.raises(ValidationError):
        GenTask(**task([{**t, "tolerance": 2} for t in five()]))
    assert GenTask(**task([{**t, "input": ""} for t in five()])).tests[0].input == ""  # no stdin is allowed


def test_hint_schema():
    assert GenHint(text="Think about sorting.").text
    with pytest.raises(ValidationError):
        GenHint(text="")
