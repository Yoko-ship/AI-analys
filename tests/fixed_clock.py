"""Give one module a fixed clock, so a test does not depend on the day it runs.

A rule that asks «has this period ended?» or «is this fact still valid?»
answers differently as the calendar moves. Tests that read the real date
passed in December 2026 and failed on 1 January 2027.
"""
from datetime import datetime, timezone


def fix_clock(monkeypatch, module, *moment):
    """Make ``datetime.now()`` inside ``module`` return this UTC moment."""
    fixed = datetime(*moment, tzinfo=timezone.utc)

    class FixedClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed.astimezone(tz) if tz else fixed.replace(tzinfo=None)

    monkeypatch.setattr(module, "datetime", FixedClock)
