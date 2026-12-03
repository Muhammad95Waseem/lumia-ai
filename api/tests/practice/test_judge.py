"""Judge unit tests with fixed fixtures (PRD SBX-9, SBX-10, QZ-10; TD 13.2)."""

import pytest

from app import judge
from app.errors import AppError
from app.judge import HiddenTest, QuizKey, clean_text, judge_tests, matches, normalise, score_quiz


def ok(stdout: str, ms: int = 12) -> dict:
    return {"status": "ok", "exit_code": 0, "stdout": stdout, "stderr": "", "time_ms": ms}


def bad(status: str, stderr: str = "", stdout: str = "") -> dict:
    return {"status": status, "exit_code": 1, "stdout": stdout, "stderr": stderr, "time_ms": 5}


def harness(*results: dict, compile_ok: bool = True, output: str = "") -> dict:
    return {"compile": {"ok": compile_ok, "output": output}, "results": list(results)}


T = HiddenTest("1", "3\n", True)
H = HiddenTest("2", "4\n", False)


def test_whitespace_normalisation():
    assert normalise("a  \nb\t\n\n\n") == ["a", "b"]
    assert normalise("a\r\nb\r\n") == ["a", "b"]
    assert normalise("") == []
    assert normalise("\n a\n") == ["", " a"]  # leading blank lines and indentation are kept
    assert matches(HiddenTest("", "x y\n", True), "x y   \n\n\n")
    assert not matches(HiddenTest("", "x y", True), "x  y")


def test_float_compare_uses_relative_or_absolute_tolerance():
    f = HiddenTest("", "3.14159265 2", True, "float")
    assert matches(f, "3.1415927 2.0")
    assert not matches(f, "3.15 2")
    assert not matches(HiddenTest("", "1", True, "float"), "1 2")  # token count differs
    assert not matches(HiddenTest("", "1\n2", True, "float"), "1")  # line count differs
    big = HiddenTest("", "1000000", True, "float", tolerance=1e-3)
    assert matches(big, "1000999") and not matches(big, "1002000")
    assert matches(HiddenTest("", "0", True, "float", tolerance=0.5), "0.4")
    assert matches(HiddenTest("", "abc 1.0", True, "float"), "abc 1")
    assert not matches(HiddenTest("", "abc 1.0", True, "float"), "abd 1")
    assert not matches(HiddenTest("", "1000", True, "float"), "1_000")  # underscores are not numbers
    assert not matches(HiddenTest("", "1", True, "float"), "nan")


def test_unordered_compares_sorted_tokens_per_line():
    u = HiddenTest("", "1 2 3\n4 5", True, "unordered")
    assert matches(u, "3 1 2\n5 4")
    assert not matches(u, "4 5\n1 2 3")  # lines keep their order
    assert not matches(u, "1 2 2\n4 5")
    assert not matches(u, "1 2\n4 5")


def test_all_pass():
    r = judge_tests([T, H], harness(ok("3"), ok("4\n")))
    assert (r.overall, r.passed, r.total, r.visible_passed, r.visible_total) == ("passed", 2, 2, 1, 1)
    assert r.compile_error is None and [o.verdict for o in r.outcomes] == ["passed", "passed"]
    assert r.outcomes[0].actual == "3" and r.outcomes[0].visible and not r.outcomes[1].visible


def test_wrong_answer_and_counts():
    r = judge_tests([T, H], harness(ok("3"), ok("5")))
    assert (r.overall, r.passed, r.visible_passed) == ("wrong_answer", 1, 1)


def test_status_mapping():
    expect = {
        "timeout": "timeout",
        "output_limit": "output_limit",
        "memory": "memory_limit",
        "runtime_error": "runtime_error",
    }
    for status, verdict in expect.items():
        r = judge_tests([T], harness(bad(status, "boom")))
        assert r.overall == verdict and r.outcomes[0].verdict == verdict and r.passed == 0


def test_missing_library_is_an_environment_error():
    r = judge_tests([T], harness(bad("runtime_error", "ModuleNotFoundError: No module named 'scipy'")))
    assert r.overall == "environment_error"


def test_overall_verdict_priority():
    r = judge_tests([T, H, T], harness(ok("9"), bad("timeout"), bad("runtime_error", "Traceback")))
    assert r.overall == "runtime_error"
    r = judge_tests([T, H], harness(ok("9"), bad("memory")))
    assert r.overall == "memory_limit"


def test_compile_error_is_a_normal_result():
    r = judge_tests([T, H], harness(compile_ok=False, output="/work/ab12/main.cpp:3:5: error: expected ';'"))
    assert r.overall == "compilation_error" and r.passed == 0 and r.total == 2
    assert r.compile_error == "main.cpp:3:5: error: expected ';'"
    assert all(o.verdict == "compilation_error" and o.actual is None for o in r.outcomes)


def test_incomplete_or_malformed_results_never_pass():
    for broken in (
        harness(ok("3")),  # one result for two tests
        harness(ok("3"), ok("4"), ok("5")),
        {"compile": {"ok": True}, "results": "x"},
        {"results": []},
        harness(ok("3"), {"status": "ok"}),
        harness(ok("3"), {**ok("4"), "status": "mystery"}),
        harness(ok("3"), {**ok("4"), "time_ms": "1"}),
        harness(ok("3"), "nope"),
    ):
        with pytest.raises(AppError) as e:
            judge_tests([T, H], broken)
        assert e.value.status == 502 and e.value.code == "sandbox_error"


def test_no_tests_is_an_internal_error():
    with pytest.raises(AppError) as e:
        judge_tests([], harness())
    assert e.value.status == 500


def test_messages_are_trimmed_of_host_paths_and_control_characters():
    text = 'Traceback:\n  File "/work/0123abcd/main.py", line 4, in <module>\n\x1b[31mred\x00\nValueError'
    out = clean_text(text)
    assert "/work" not in out and 'File "main.py", line 4' in out
    assert "\x1b" not in out and "\x00" not in out and "ValueError" in out
    assert clean_text("a/b/c and 3/4") == "a/b/c and 3/4"  # not a path
    long = clean_text("x" * 5000)
    assert len(long) < 2100 and long.endswith("(output trimmed)")
    r = judge_tests([T], harness(bad("runtime_error", 'File "/opt/lumia/x/y.py", line 1')))
    assert r.outcomes[0].stderr == 'File "y.py", line 1'


def keys() -> list[QuizKey]:
    return [
        QuizKey("q1", ["a", "b", "c", "d"], "a", "loops", "recall"),
        QuizKey("q2", ["a", "b", "c", "d"], "c", "loops", "application"),
        QuizKey("q3", ["a", "b", "c", "d"], "b", "recursion", "recall"),
        QuizKey("q4", ["a", "b", "c", "d"], "d", None, None),
    ]


def test_score_quiz_counts_and_aggregates():
    s = score_quiz(keys(), {"q1": "a", "q2": "a", "q3": None, "q4": "d"})
    assert (s.total, s.correct, s.incorrect, s.unanswered, s.percent) == (4, 2, 1, 1, 50.0)
    assert s.per_question == {"q1": True, "q2": False, "q3": False, "q4": True}
    assert s.per_topic == {"loops": (1, 2), "recursion": (0, 1)}  # a question without a topic is not tallied
    assert s.per_type == {"recall": (1, 2), "application": (0, 1)}


def test_omitted_questions_count_as_unanswered_and_percent_is_rounded():
    s = score_quiz(keys()[:3], {"q1": "a"})
    assert (s.correct, s.incorrect, s.unanswered, s.percent) == (1, 0, 2, 33.33)
    assert score_quiz(keys(), {k.question_id: k.correct_option_id for k in keys()}).percent == 100.0
    assert score_quiz(keys(), {k.question_id: None for k in keys()}).percent == 0.0


def test_score_quiz_rejects_tampering_and_empty_submissions():
    for answers in ({}, {"zzz": "a"}, {"q1": "e"}, {"q1": "a", "q9": None}, {"q1": ""}):
        with pytest.raises(AppError) as e:
            score_quiz(keys(), answers)
        assert e.value.status == 422 and e.value.code == "validation_error"
        assert "zzz" not in str(e.value.details)  # the submitted value is never echoed
    with pytest.raises(AppError) as e:
        score_quiz([], {"q1": "a"})
    assert e.value.status == 500


def test_module_has_no_io():
    assert not any(name in vars(judge) for name in ("requests", "httpx", "os", "subprocess"))
