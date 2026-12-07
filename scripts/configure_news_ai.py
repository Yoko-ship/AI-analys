"""Apply the news AI provider and persist both gateways' private settings.

The provider is chosen here, in reviewed and versioned code, and every deployment
applies it. It is never inferred from which gateway happens to be logged in: that
once switched production to Codex on its own and kept it there, because the inferred
choice was written into the server's env file and never revisited.

Both gateways stay prepared, so switching provider is a one-line change to PROVIDER.
Other worker settings in the env files are preserved.
"""
from __future__ import annotations

import os
import argparse
import json
from pathlib import Path
import secrets
import sys

PROVIDER = "claude"
PROVIDERS = ("claude", "codex")


def _read(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    return dict(line.split("=", 1) for line in path.read_text().splitlines()
                if "=" in line and not line.lstrip().startswith("#"))


def _write(path: Path, values: dict[str, str]) -> None:
    previous = os.umask(0o077)
    try:
        temporary = path.with_suffix(".tmp")
        temporary.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
        temporary.chmod(0o600)
        temporary.replace(path)
    finally:
        os.umask(previous)


def configure(directory: Path, *, provider: str = PROVIDER, codex_health: dict | None = None) -> None:
    """Select ``provider`` for the collector and keep both gateways' settings current.

    ``codex_health`` is the Codex gateway's /health reply. It can only refuse a
    selected Codex that is logged out; it never selects a provider.
    """
    if provider not in PROVIDERS:
        raise ValueError(f"Unsupported news AI provider {provider!r}; use one of {', '.join(PROVIDERS)}")
    if (codex_health is not None and provider == "codex"
            and not (isinstance(codex_health, dict) and codex_health.get("logged_in") is True)):
        raise ValueError("Selected Codex gateway is not logged in; collector settings were preserved")
    gateway_path = directory / "codex-gateway.env"
    news_path = directory / "news-collector.env"
    news = _read(news_path)
    gateway = _read(gateway_path)
    secret = gateway.get("CODEX_GATEWAY_SECRET") or secrets.token_hex(32)
    gateway.update(CODEX_GATEWAY_SECRET=secret, CODEX_HOME="/app/codex-home")
    gateway.setdefault('CODEX_GATEWAY_CONCURRENCY', '1')
    news['CODEX_GATEWAY_SECRET'] = secret
    news['NEWS_AI_PROVIDER'] = provider
    news.setdefault('NEWS_CLAUDE_GATEWAY_URL', 'http://uzstock-claude-gateway:8080')
    news.setdefault('NEWS_CODEX_GATEWAY_URL', 'http://uzstock-codex-gateway:8080')
    news.setdefault('NEWS_PUSH_URL', 'http://uzstock-web:8000')
    news.setdefault("NEWS_CODEX_MODEL", "gpt-6-luna")
    news.setdefault("NEWS_CODEX_FALLBACK_MODEL", "gpt-6.1-terra")
    news.setdefault("NEWS_CODEX_REASONING", "low")
    news.setdefault("NEWS_CODEX_TIMEOUT", "180")
    _write(gateway_path, gateway)
    _write(news_path, news)


def planner_env(directory: Path) -> None:
    """Export only the selected provider's gateway and model settings to the web container."""
    news = _read(directory / "news-collector.env")
    provider = news.get("NEWS_AI_PROVIDER", PROVIDER).strip().lower()
    prefix = "NEWS_CODEX_" if provider == "codex" else "NEWS_CLAUDE_"
    secret = "CODEX_GATEWAY_SECRET" if provider == "codex" else "CLAUDE_GATEWAY_SECRET"
    settings = {key: news[key] for key in (secret, *(prefix + suffix for suffix in
                ("MODEL", "FALLBACK_MODEL", "GATEWAY_URL", "REASONING", "EFFORT", "TIMEOUT"))) if key in news}
    settings["NEWS_AI_PROVIDER"] = provider
    _write(directory / "marketing-planner.env", settings)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--codex-health-stdin', action='store_true',
                        help="Refuse a selected Codex whose gateway health (stdin) is logged out")
    parser.add_argument('--planner-env', action='store_true', help='Export only the planner gateway and model settings')
    args = parser.parse_args()
    try:
        health = json.load(sys.stdin) if args.codex_health_stdin else None
        if args.codex_health_stdin and not isinstance(health, dict):
            raise ValueError('Gateway health must be a JSON object')
        configure(args.directory, codex_health=health)
        if args.planner_env:
            planner_env(args.directory)
    except ValueError as exc:
        parser.exit(1, f'{exc}\n')
