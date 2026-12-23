"""The backend test files, dealt out to the CI machines that run them side by side.

    python tests/parts.py 2 5      the second of five parts, one path a line
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def files(part: int, count: int) -> list[str]:
    """Every ``count``-th file by name, whole files only: fixtures are shared within one."""
    if not 1 <= part <= count:
        raise ValueError(f"part {part} of {count} does not exist")
    found = {path.relative_to(ROOT).as_posix()
             for pattern in ("test_*.py", "*_test.py") for path in (ROOT / "tests").rglob(pattern)}
    return sorted(found)[part - 1::count]


if __name__ == "__main__":
    print("\n".join(files(int(sys.argv[1]), int(sys.argv[2]))))
