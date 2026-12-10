"""Whether email delivery and verification are switched on.

Kept apart from ``email_delivery`` so code that scheduled workers also import
(such as the account model) can ask this without reaching the SMTP secrets.
"""
from __future__ import annotations

import os


def _env(name: str) -> str:
    return os.getenv(name, "").strip()


def is_configured() -> bool:
    return bool(_env("SMTP_HOST") and _env("SMTP_FROM"))


def verification_enabled() -> bool:
    return is_configured() and _env("EMAIL_VERIFICATION").lower() != "off"
