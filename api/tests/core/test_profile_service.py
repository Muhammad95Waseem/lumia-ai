from app.services import profile
from tests.conftest import USER_A, FakeDB


def test_empty_profile() -> None:
    assert profile.build_text(None, [], 0) == "No learner profile yet."
    assert profile.build_text({}, [], 0) == "No learner profile yet."


def test_summary_is_derived_text_only() -> None:
    text = profile.build_text(
        {
            "goals": ["pass the algorithms exam"],
            "subject_levels": {"python": "beginner"},
            "struggle_topics": ["recursion"],
            "style_prefs": {"explanations": "short examples"},
        },
        ["Sorting", "Graphs"],
        3,
    )
    assert "Goals: pass the algorithms exam" in text and "Levels: python: beginner" in text
    assert "Struggles with: recursion" in text and "Preferences: explanations: short examples" in text
    assert "Currently learning: Sorting; Graphs" in text and "Topics already understood: 3" in text


def test_emails_and_ids_are_scrubbed_and_length_is_bounded() -> None:
    uid = "11111111-1111-4111-8111-111111111111"
    text = profile.build_text(
        {"goals": [f"mail me at jane.doe@example.com about {uid}", "x" * 500], "struggle_topics": ["a"] * 50}, [], 0
    )
    assert "@" not in text and uid not in text and "jane" not in text
    assert len(text) <= profile.MAX_TOTAL_CHARS and "x" * (profile.MAX_ITEM_CHARS + 1) not in text


def test_malformed_values_are_ignored() -> None:
    text = profile.build_text(
        {"goals": "not a list", "subject_levels": ["not", "a", "dict"], "struggle_topics": [None, ""]}, [], 0
    )
    assert text == "No learner profile yet."


async def test_learner_summary_reads_only_the_callers_rows() -> None:
    db = FakeDB()
    db.tables["learning_profiles"] = [
        {"user_id": USER_A, "goals": ["learn graphs"], "style_prefs": {}, "subject_levels": {}, "struggle_topics": []},
        {"user_id": "other", "goals": ["secret goal"], "style_prefs": {}, "subject_levels": {}, "struggle_topics": []},
    ]
    db.tables["subject_topics"] = [
        {"user_id": USER_A, "name": "Graphs", "status": "learning"},
        {"user_id": USER_A, "name": "Sorting", "status": "understood"},
        {"user_id": "other", "name": "Hidden", "status": "learning"},
    ]
    out = await profile.learner_summary(db, USER_A)
    assert "learn graphs" in out.text and "Graphs" in out.text and "Topics already understood: 1" in out.text
    assert "secret" not in out.text and "Hidden" not in out.text
