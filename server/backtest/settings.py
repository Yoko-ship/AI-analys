"""config/backtest.json, without its comments."""
from functools import lru_cache
import json
from pathlib import Path
from typing import Any

PATH = Path(__file__).resolve().parents[2] / 'config' / 'backtest.json'


@lru_cache(maxsize=1)
def settings() -> dict[str, Any]:
    return {key: value for key, value in json.loads(PATH.read_text(encoding='utf-8')).items() if not key.startswith('_')}
