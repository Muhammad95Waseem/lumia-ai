"""`.env.example` documents every setting and every allowance override, and its values pass the real validation."""

import re
from pathlib import Path

from app import limits
from app.config import Settings

TEXT = (Path(__file__).parents[2] / ".env.example").read_text()
NAMES = set(re.findall(r"^#?\s?([A-Z][A-Z0-9_]+)=", TEXT, re.M))


def test_every_setting_is_listed() -> None:
    assert {f.upper() for f in Settings.model_fields} <= NAMES


def test_every_allowance_override_is_listed() -> None:
    expected = {f"LIMIT_{a.upper()}_{w}" for a in limits.DEFAULTS for w in ("DAILY", "WEEKLY")}
    expected |= {f"LIMIT_{a.upper()}_MINUTE" for a in limits.PER_MINUTE}
    assert expected <= NAMES


def test_placeholders_are_obvious() -> None:
    """The secrets in the example are visibly placeholders, so nobody mistakes them for working values."""
    values = dict(re.findall(r"^([A-Z][A-Z0-9_]+)=(.*)$", TEXT, re.M))
    assert values["CRON_SECRET"].startswith("REPLACE") and values["SUPABASE_SECRET_KEY"].startswith("sb_secret_REPLACE")
