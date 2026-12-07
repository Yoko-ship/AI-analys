from pathlib import Path
import json
import subprocess
import sys

import pytest

from scripts.configure_news_ai import PROVIDER, configure, planner_env


def read_env(path):
    return dict(line.split("=", 1) for line in path.read_text().splitlines() if "=" in line)


def configure_after_codex_health(directory, status):
    return subprocess.run(
        [sys.executable, 'scripts/configure_news_ai.py', str(directory), '--codex-health-stdin'],
        input=json.dumps(status), text=True, capture_output=True, check=False,
    )


def test_tracked_provider_is_claude():
    # The deployed provider is a reviewed, versioned decision, not a server-side leftover.
    assert PROVIDER == "claude"


def test_preparing_gateways_preserves_settings_and_persists_the_gateway_secret(tmp_path):
    news = tmp_path / "news-collector.env"
    news.write_text("CLAUDE_GATEWAY_SECRET=existing-secret\nNEWS_BATCH_SIZE=7\n")
    configure(tmp_path)
    gateway = tmp_path / "codex-gateway.env"
    settings = read_env(news)
    assert settings["NEWS_AI_PROVIDER"] == "claude"
    assert settings["NEWS_CLAUDE_GATEWAY_URL"] == "http://uzstock-claude-gateway:8080"
    assert settings["NEWS_CODEX_GATEWAY_URL"] == "http://uzstock-codex-gateway:8080"
    assert settings["NEWS_PUSH_URL"] == "http://uzstock-web:8000"
    assert settings["NEWS_BATCH_SIZE"] == "7"
    assert settings["CLAUDE_GATEWAY_SECRET"] == "existing-secret"
    secret = read_env(gateway)["CODEX_GATEWAY_SECRET"]
    assert len(secret) >= 32
    assert settings["CODEX_GATEWAY_SECRET"] == secret
    if sys.platform != "win32":  # Windows stat does not report POSIX permissions.
        assert gateway.stat().st_mode & 0o777 == 0o600
        assert news.stat().st_mode & 0o777 == 0o600
    configure(tmp_path)
    assert read_env(gateway)["CODEX_GATEWAY_SECRET"] == secret


@pytest.mark.parametrize("status", [{"logged_in": True}, {"logged_in": False}, {}])
def test_a_logged_in_gateway_never_chooses_the_provider(tmp_path, status):
    # Production switched to Codex on its own: the deploy selected whichever gateway was
    # logged in and the choice then stuck in the server's env file. Login state is
    # health, not a selection.
    news = tmp_path / "news-collector.env"
    news.write_text("NEWS_AI_PROVIDER=codex\nNEWS_BATCH_SIZE=7\n")
    result = configure_after_codex_health(tmp_path, status)
    assert result.returncode == 0, result.stderr
    settings = read_env(news)
    assert settings["NEWS_AI_PROVIDER"] == PROVIDER
    assert settings["NEWS_BATCH_SIZE"] == "7"


def test_deployment_preserves_custom_endpoints(tmp_path):
    news = tmp_path / 'news-collector.env'
    news.write_text('NEWS_PUSH_URL=http://custom-web:8000\n'
                    'NEWS_CODEX_GATEWAY_URL=http://custom-codex:8080\n'
                    'NEWS_CLAUDE_GATEWAY_URL=http://custom-claude:8080\n')
    configure(tmp_path)
    settings = read_env(news)
    assert settings['NEWS_PUSH_URL'] == 'http://custom-web:8000'
    assert settings['NEWS_CODEX_GATEWAY_URL'] == 'http://custom-codex:8080'
    assert settings['NEWS_CLAUDE_GATEWAY_URL'] == 'http://custom-claude:8080'


def test_unknown_provider_is_refused_without_rewriting_settings(tmp_path):
    news = tmp_path / 'news-collector.env'
    news.write_text('NEWS_AI_PROVIDER=claude\n')
    with pytest.raises(ValueError, match="Unsupported"):
        configure(tmp_path, provider="grok")
    assert news.read_text() == 'NEWS_AI_PROVIDER=claude\n'


def test_selected_codex_without_login_fails_deployment_without_rewriting_settings(tmp_path):
    news = tmp_path / 'news-collector.env'
    original = 'NEWS_AI_PROVIDER=codex\nNEWS_BATCH_SIZE=7\n'
    news.write_text(original)
    with pytest.raises(ValueError, match='not logged in'):
        configure(tmp_path, provider='codex', codex_health={'logged_in': False})
    assert news.read_text() == original


def test_web_planner_receives_only_the_codex_gateway_and_model_settings(tmp_path):
    (tmp_path / "news-collector.env").write_text(
        "NEWS_AI_PROVIDER=codex\nNEWS_CODEX_REASONING=medium\nNEWS_CODEX_MODEL=gpt-6.1-terra\n"
        "CODEX_GATEWAY_SECRET=unit-secret\nNEWS_CODEX_GATEWAY_URL=http://example.test\n"
        "ADMIN_API_SECRET=collector-only\nCLAUDE_GATEWAY_SECRET=other-provider\n")
    planner_env(tmp_path)
    path = tmp_path / "marketing-planner.env"
    config = read_env(path)
    assert config["NEWS_CODEX_REASONING"] == "medium" and config["NEWS_CODEX_MODEL"] == "gpt-6.1-terra"
    assert config["CODEX_GATEWAY_SECRET"] == "unit-secret"
    assert "ADMIN_API_SECRET" not in config and "CLAUDE_GATEWAY_SECRET" not in config
    if sys.platform != "win32":
        assert path.stat().st_mode & 0o077 == 0


def test_web_planner_receives_the_claude_gateway_after_a_deploy(tmp_path):
    # What the deploy runs before starting the web container: configure, then export.
    (tmp_path / "news-collector.env").write_text(
        "NEWS_AI_PROVIDER=codex\nCLAUDE_GATEWAY_SECRET=claude-unit-secret\n"
        "CODEX_GATEWAY_SECRET=other-provider\nADMIN_API_SECRET=collector-only\n")
    configure(tmp_path)
    planner_env(tmp_path)
    config = read_env(tmp_path / "marketing-planner.env")
    assert config["NEWS_AI_PROVIDER"] == "claude"
    assert config["NEWS_CLAUDE_GATEWAY_URL"] == "http://uzstock-claude-gateway:8080"
    assert config["CLAUDE_GATEWAY_SECRET"] == "claude-unit-secret"
    assert "CODEX_GATEWAY_SECRET" not in config and "ADMIN_API_SECRET" not in config


def test_deploy_workflow_runs_the_provider_script_it_ships():
    workflow = Path(".github/workflows/ci.yml").read_text(encoding="utf-8")
    assert "configure_news_codex.py" not in workflow
    assert workflow.count("scripts/configure_news_ai.py") >= 2
    assert "--codex-health-stdin" in workflow
