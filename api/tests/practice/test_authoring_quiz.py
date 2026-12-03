"""author_quiz: schema-valid, independently verified, regenerated at most twice (PRD QZ-1..3; TD 7.4, 13.5)."""

import pytest

from app.ai_schemas.quiz import GenQuestion, GenQuiz, VerifyAnswer, VerifyQuiz
from app.errors import AppError
from app.services import practice
from tests.practice.conftest import FakeAi, PracticeDB

USER = "user-1"


def question(n: int, correct: str = "b") -> GenQuestion:
    return GenQuestion.model_validate(
        {
            "prompt": f"Question number {n}?",
            "option_a": f"{n} first",
            "option_b": f"{n} second",
            "option_c": f"{n} third",
            "option_d": f"{n} fourth",
            "correct": correct,
            "explanation": f"SECRET-EXPLANATION-{n}",
            "topic": "loops",
            "qtype": "recall",
            "difficulty": "beginner",
        }
    )


def quiz(*numbers: int, correct: str = "b") -> GenQuiz:
    return GenQuiz(title="Loops", questions=[question(n, correct) for n in numbers])


def answer(number: int, best: str, defensible: list[str]) -> VerifyAnswer:
    return VerifyAnswer.model_validate({"number": number, "best": best, "defensible": defensible})


def verified(count: int, *, bad: tuple[int, ...] = (), correct: str = "b") -> VerifyQuiz:
    """A reviewer reply: agrees with the author except for the (1-based) numbers listed in `bad`."""
    answers = []
    for n in range(1, count + 1):
        best = "c" if n in bad else correct
        answers.append(answer(n, best, [best]))
    return VerifyQuiz(answers=answers)


async def author(ai: FakeAi, count: int = 3, **kw):
    args = dict(topic="loops", context="", count=count, difficulty=None)
    return await practice.author_quiz(PracticeDB(), object(), ai, USER, **{**args, **kw})


async def test_valid_quiz_is_verified_and_converted(slots):
    ai = FakeAi(quiz(1, 2, 3), verified(3))
    result = await author(ai)
    assert result.title == "Loops" and len(result.questions) == 3
    first = result.questions[0]
    assert first.options == ["1 first", "1 second", "1 third", "1 fourth"] and first.correct_index == 1
    assert (first.topic, first.qtype, first.difficulty) == ("loops", "recall", "beginner")
    assert [c["schema"] for c in ai.calls] == [GenQuiz, VerifyQuiz]
    assert len(slots) == 2 and set(slots) == {USER}  # every Gemini call is inside a slot


async def test_the_reviewer_never_sees_the_key_or_the_explanation(slots):
    ai = FakeAi(quiz(1, 2, 3), verified(3))
    await author(ai)
    verify_prompt = ai.calls[1]["prompt"]
    assert "Question number 1?" in verify_prompt and "b) 1 second" in verify_prompt
    assert "SECRET-EXPLANATION" not in verify_prompt and "correct" not in verify_prompt.lower()
    assert "SECRET-EXPLANATION" not in ai.calls[0]["prompt"]  # nor does the author prompt carry anything of the kind


async def test_personalisation_and_inputs_reach_the_author_prompt(slots):
    ai = FakeAi(quiz(1, 2, 3), verified(3))
    await author(ai, topic="recursion", context="chat context", difficulty="advanced")
    prompt = ai.calls[0]["prompt"]
    assert "recursion" in prompt and "chat context" in prompt and "Difficulty: advanced." in prompt
    assert "likes short examples" in prompt and "exactly 3 questions" in prompt


async def test_a_question_that_fails_verification_is_regenerated(slots):
    ai = FakeAi(quiz(1, 2, 3), verified(3, bad=(2,)), quiz(4), verified(1))
    result = await author(ai)
    assert [q.prompt for q in result.questions] == ["Question number 1?", "Question number 3?", "Question number 4?"]
    assert [c["schema"] for c in ai.calls] == [GenQuiz, VerifyQuiz, GenQuiz, VerifyQuiz]
    second = ai.calls[2]["prompt"]
    assert "exactly 1 questions" in second and "<avoid>" in second and "Question number 1?" in second


async def test_ambiguity_defensible_set_must_be_exactly_the_authors_option(slots):
    ai = FakeAi(
        quiz(1, 2, 3),
        VerifyQuiz(
            answers=[
                answer(1, "b", ["b"]),
                answer(2, "b", ["b", "d"]),  # a second option an expert could defend
                answer(3, "b", ["b"]),
            ]
        ),
        quiz(4),
        verified(1),
    )
    result = await author(ai)
    assert [q.prompt for q in result.questions] == ["Question number 1?", "Question number 3?", "Question number 4?"]


async def test_a_missing_verification_answer_rejects_the_question(slots):
    short = VerifyQuiz(answers=[answer(1, "b", ["b"])])  # nothing for questions 2 and 3
    ai = FakeAi(quiz(1, 2, 3), short, quiz(4, 5), verified(2))
    result = await author(ai)
    assert len(result.questions) == 3 and ai.calls[2]["prompt"].count("exactly 2 questions") == 1


async def test_invalid_twice_then_a_third_failure_gives_up(slots):
    rejected = (1, 2, 3)
    ai = FakeAi(
        quiz(1, 2, 3),
        verified(3, bad=rejected),
        quiz(4, 5, 6),
        verified(3, bad=rejected),
        quiz(7, 8, 9),
        verified(3, bad=rejected),
    )
    with pytest.raises(AppError) as e:
        await author(ai)
    assert (e.value.status, e.value.code) == (502, "ai_invalid_output")
    assert len(ai.calls) == 6  # one attempt and two regenerations, no more


async def test_long_quizzes_are_generated_in_batches_of_ten(slots):
    ai = FakeAi(quiz(*range(1, 11)), verified(10), quiz(11, 12), verified(2))
    result = await author(ai, count=12)
    assert len(result.questions) == 12
    assert "exactly 10 questions" in ai.calls[0]["prompt"] and "exactly 2 questions" in ai.calls[2]["prompt"]


async def test_extra_questions_from_the_model_are_dropped(slots):
    ai = FakeAi(quiz(1, 2, 3, 4, 5), verified(3))
    result = await author(ai)
    assert len(result.questions) == 3


async def test_a_repeated_question_is_not_accepted_twice(slots):
    # batch 1 yields two, batch 2 repeats question 2 (nothing is left to verify), batch 3 brings question 9
    ai = FakeAi(quiz(1, 2), verified(2), quiz(2), quiz(9), verified(1))
    result = await author(ai, count=3)
    assert [q.prompt for q in result.questions][-1] == "Question number 9?"
    assert len({q.prompt for q in result.questions}) == 3


async def test_count_is_bounded_and_nothing_is_called_when_it_is_not(slots):
    for count in (2, 51, 0, -1):
        ai = FakeAi()
        with pytest.raises(AppError) as e:
            await author(ai, count=count)
        assert (e.value.status, e.value.code) == (422, "validation_error") and ai.calls == []
    ai = FakeAi(quiz(*range(1, 11)), verified(10))
    assert len((await author(ai, count=10)).questions) == 10  # the default size works


async def test_errors_from_gemini_propagate_unchanged(slots):
    busy = AppError(503, "ai_busy", "The AI is busy.")
    with pytest.raises(AppError) as e:
        await author(FakeAi(busy))
    assert e.value is busy
    with pytest.raises(AppError) as e2:
        await author(FakeAi(quiz(1, 2, 3), AppError(502, "ai_invalid_output", "bad")))
    assert e2.value.code == "ai_invalid_output"


async def test_nothing_is_persisted_and_nothing_is_charged(slots):
    db = PracticeDB()
    ai = FakeAi(quiz(1, 2, 3), verified(3))
    await practice.author_quiz(db, object(), ai, USER, topic="t", context="", count=3, difficulty=None)
    assert db.calls == []  # no table write, no rpc: the caller charges and the generate_* step persists
