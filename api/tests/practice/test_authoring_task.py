"""author_task: validated in the sandbox, regenerated at most twice, platform failures never regenerate (PRD SBX-1..5)."""

import pytest

from app.ai_schemas.task import GenTask
from app.errors import AppError
from app.services import practice
from tests.practice.conftest import FakeAi, PracticeDB

USER = "user-1"
REFERENCE = "print(int(input()) * 2)\n"
STARTER = "n = int(input())\n# print the answer here\n"
CPP_REFERENCE = "#include <iostream>\nint main() { int n; std::cin >> n; std::cout << n * 2; }\n"
CPP_STARTER = "#include <iostream>\nint main() {\n    // read n and print the result\n}\n"


def case(stdin: str, expected: str, visible: bool, compare: str = "exact", tolerance: float = 0) -> dict:
    return {"input": stdin, "expected": expected, "visible": visible, "compare": compare, "tolerance": tolerance}


def doubling_tests() -> list[dict]:
    """A hidden test first on purpose: the authored task must put the visible tests first."""
    return [
        case("0", "0", False),
        case("1", "2", True),
        case("2", "4", True),
        case("3", "6", True),
        case("50", "100", False),
    ]


def gen_task(**kw) -> GenTask:
    base = {
        "title": "Double it",
        "statement_md": "Read an integer and print twice its value.",
        "language": "python",
        "starter_code": STARTER,
        "tests": doubling_tests(),
        "reference_solution": REFERENCE,
        "topic": "input and output",
        "difficulty": "beginner",
    }
    return GenTask.model_validate({**base, **kw})


def harness(outputs: list[str], *, status: str = "ok", stderr: str = "") -> dict:
    return {
        "compile": {"ok": True, "output": ""},
        "results": [{"status": status, "stdout": o, "stderr": stderr, "time_ms": 3} for o in outputs],
    }


GOOD = ["2", "4", "6", "0", "100"]  # the expected outputs, in the order visible-first


def compile_failure(output: str) -> dict:
    return {"compile": {"ok": False, "output": output}, "results": []}


class FakeSandbox:
    def __init__(self, *outcomes) -> None:
        self.outcomes = list(outcomes)
        self.calls: list[dict] = []

    async def run_tests(self, db, cfg, user_id, *, language, source, inputs):
        self.calls.append({"user_id": user_id, "language": language, "source": source, "inputs": inputs})
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def use_sandbox(monkeypatch, *outcomes) -> FakeSandbox:
    fake = FakeSandbox(*outcomes)
    monkeypatch.setattr(practice.sandbox, "run_tests", fake.run_tests)
    return fake


async def author(ai: FakeAi, db: PracticeDB | None = None, **kw):
    args = {"topic": "io", "context": "", "language": None, "difficulty": None}
    return await practice.author_task(db or PracticeDB(), object(), ai, USER, **{**args, **kw})


async def test_a_task_whose_reference_passes_every_test_is_accepted(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch, harness(GOOD))
    ai = FakeAi(gen_task())
    task = await author(ai)
    assert task.title == "Double it" and task.language == "python" and task.reference_solution == REFERENCE
    assert [t.visible for t in task.tests] == [True, True, True, False, False]  # visible first (SBX-1)
    assert [t.input for t in task.tests] == ["1", "2", "3", "0", "50"]
    assert all(t.tolerance is None for t in task.tests)  # 0 means the default tolerance
    assert (
        len(sbx.calls) == 1
        and sbx.calls[0]["source"] == REFERENCE
        and sbx.calls[0]["inputs"] == ["1", "2", "3", "0", "50"]
    )
    assert len(slots) == 1


async def test_a_reference_that_fails_a_hidden_test_is_regenerated(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch, harness(["2", "4", "6", "0", "101"]), harness(GOOD))
    ai = FakeAi(gen_task(), gen_task(title="Double it, again"))
    task = await author(ai)
    assert task.title == "Double it, again" and len(ai.calls) == 2 and len(sbx.calls) == 2
    assert "previous_attempt" not in ai.calls[0]["prompt"]
    retry = ai.calls[1]["prompt"]
    assert "<previous_attempt>" in retry and "test 5: wrong_answer" in retry and "did not pass its own tests" in retry


async def test_a_runtime_failure_of_the_reference_is_described_to_the_author(slots, monkeypatch):
    use_sandbox(
        monkeypatch, harness(GOOD[:3] + ["", ""], status="runtime_error", stderr="NameError: nope"), harness(GOOD)
    )
    ai = FakeAi(gen_task(), gen_task())
    await author(ai)
    retry = ai.calls[1]["prompt"]
    assert "runtime_error" in retry and "NameError: nope" in retry


async def test_it_gives_up_after_one_attempt_and_two_regenerations(slots, monkeypatch):
    wrong = harness(["x"] * 5)
    sbx = use_sandbox(monkeypatch, wrong, wrong, wrong)
    ai = FakeAi(gen_task(), gen_task(), gen_task())
    with pytest.raises(AppError) as e:
        await author(ai)
    assert (e.value.status, e.value.code) == (502, "ai_invalid_output")
    assert len(ai.calls) == 3 and len(sbx.calls) == 3


async def test_a_platform_failure_is_never_a_task_defect(slots, monkeypatch):
    down = AppError(503, "sandbox_unavailable", "Code execution is temporarily unavailable.")
    sbx = use_sandbox(monkeypatch, down)
    ai = FakeAi(gen_task(), gen_task())
    with pytest.raises(AppError) as e:
        await author(ai)
    assert e.value is down and len(ai.calls) == 1 and len(sbx.calls) == 1  # no regeneration


async def test_an_unusable_harness_result_is_a_platform_error_not_a_regeneration(slots, monkeypatch):
    use_sandbox(monkeypatch, {"compile": {"ok": True, "output": ""}, "results": []})  # fewer results than tests
    ai = FakeAi(gen_task(), gen_task())
    with pytest.raises(AppError) as e:
        await author(ai)
    assert (e.value.status, e.value.code) == (502, "sandbox_error") and len(ai.calls) == 1


async def test_a_starter_that_gives_the_solution_away_is_rejected_without_a_sandbox_job(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch, harness(GOOD))
    ai = FakeAi(gen_task(starter_code=REFERENCE), gen_task())
    await author(ai)
    assert len(sbx.calls) == 1 and "too close to the reference solution" in ai.calls[1]["prompt"]


async def test_python_may_import_only_the_standard_library_numpy_and_pandas(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch, harness(GOOD), harness(GOOD))
    numpy_ref = "import numpy as np\nimport math, sys\nfrom collections import deque\nprint(int(input()) * 2)\n"
    ai = FakeAi(gen_task(reference_solution="import scipy.stats\nprint(1)\n"), gen_task(reference_solution=numpy_ref))
    task = await author(ai)
    assert task.reference_solution == numpy_ref and len(sbx.calls) == 1  # only the second attempt reached the sandbox
    assert "imports scipy" in ai.calls[1]["prompt"]


async def test_python_that_does_not_parse_is_rejected_statically(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch, harness(GOOD))
    ai = FakeAi(gen_task(starter_code="def f(:\n"), gen_task())
    await author(ai)
    assert len(sbx.calls) == 1 and "starter code is not valid Python" in ai.calls[1]["prompt"]


async def test_the_requested_language_is_never_replaced(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch)
    ai = FakeAi(gen_task(), gen_task(), gen_task())  # always Python although Java was asked for
    with pytest.raises(AppError) as e:
        await author(ai, language="java")
    assert e.value.code == "ai_invalid_output" and sbx.calls == [] and len(ai.calls) == 3
    assert "must be written in java" in ai.calls[1]["prompt"]


async def test_an_unsupported_language_is_refused_before_any_call(slots, monkeypatch):
    sbx = use_sandbox(monkeypatch)
    ai = FakeAi()
    with pytest.raises(AppError) as e:
        await author(ai, language="ruby")
    assert (e.value.status, e.value.code) == (422, "unsupported_language") and ai.calls == [] and sbx.calls == []


async def test_a_compiled_starter_is_compiled_once_in_the_sandbox(slots, monkeypatch):
    starter_run = {
        "compile": {"ok": True, "output": ""},
        "results": [{"status": "ok", "stdout": "", "stderr": "", "time_ms": 1}],
    }
    sbx = use_sandbox(monkeypatch, harness(GOOD), starter_run)
    ai = FakeAi(gen_task(language="cpp", reference_solution=CPP_REFERENCE, starter_code=CPP_STARTER))
    task = await author(ai, language="cpp")
    assert task.language == "cpp" and len(sbx.calls) == 2
    assert (
        sbx.calls[1]["source"] == CPP_STARTER and sbx.calls[1]["inputs"] == ["1"] and sbx.calls[1]["language"] == "cpp"
    )


async def test_a_starter_that_does_not_compile_is_regenerated(slots, monkeypatch):
    bad = compile_failure("main.cpp:3:5: error: expected ';' /work/abc123/main.cpp")
    good_starter = {
        "compile": {"ok": True, "output": ""},
        "results": [{"status": "ok", "stdout": "", "stderr": "", "time_ms": 1}],
    }
    use_sandbox(monkeypatch, harness(GOOD), bad, harness(GOOD), good_starter)
    cpp = {"language": "cpp", "reference_solution": CPP_REFERENCE, "starter_code": CPP_STARTER}
    ai = FakeAi(gen_task(**cpp), gen_task(**cpp))
    await author(ai)
    retry = ai.calls[1]["prompt"]
    assert "starter code does not compile" in retry and "expected ';'" in retry and "/work" not in retry


async def test_a_reference_that_does_not_compile_is_reported_with_the_compiler_text(slots, monkeypatch):
    use_sandbox(
        monkeypatch,
        compile_failure("Main.java:2: error: cannot find symbol"),
        compile_failure("again"),
        compile_failure("again"),
    )
    java = {"language": "java", "reference_solution": "class Main {}", "starter_code": "public class Main {\n}\n"}
    ai = FakeAi(gen_task(**java), gen_task(**java), gen_task(**java))
    with pytest.raises(AppError):
        await author(ai)
    assert "Compiler output: Main.java:2: error: cannot find symbol" in ai.calls[1]["prompt"]


async def test_tolerance_and_compare_modes_are_carried_over(slots, monkeypatch):
    use_sandbox(monkeypatch, harness(["1.0", "2.0", "3.0", "4.0", "5.0"]))
    tests = [
        case("1", "1.0", True, "float", 0.001),
        case("2", "2.0", True, "float", 0),
        case("3", "3.0", True, "exact"),
        case("4", "4.0", False, "unordered"),
        case("5", "5.0", False, "float", 0.5),
    ]
    task = await author(FakeAi(gen_task(tests=tests)))
    assert [(t.compare, t.tolerance) for t in task.tests] == [
        ("float", 0.001),
        ("float", None),
        ("exact", None),
        ("unordered", None),
        ("float", 0.5),
    ]


async def test_the_prompt_carries_the_inputs_and_the_learner_summary(slots, monkeypatch):
    use_sandbox(monkeypatch, harness(GOOD))
    ai = FakeAi(gen_task())
    await author(ai, topic="loops", context="chat context", language="python", difficulty="advanced")
    prompt = ai.calls[0]["prompt"]
    assert "loops" in prompt and "chat context" in prompt and "Language: python." in prompt
    assert "Difficulty: advanced." in prompt and "likes short examples" in prompt


async def test_authoring_persists_nothing_and_charges_nothing(slots, monkeypatch):
    use_sandbox(monkeypatch, harness(GOOD))
    db = PracticeDB()
    await author(FakeAi(gen_task()), db)
    assert db.calls == []
