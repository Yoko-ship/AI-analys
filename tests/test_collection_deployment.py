import textwrap
import re
import shlex
from pathlib import Path
from collection_ops.registry import JOBS

ROOT = Path(__file__).resolve().parents[1]

def units():
    workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    start = workflow.index("          def worker(")
    end = workflow.index("          for name, content in units.items():", start)
    namespace = {}
    exec(textwrap.dedent(workflow[start:end]), namespace)
    return namespace["units"], workflow

def test_host_monitor_is_installed_and_started_without_privileging_the_web():
    installed, workflow = units()
    service = installed["/etc/systemd/system/uzstock-collection-monitor.service"]
    timer = installed["/etc/systemd/system/uzstock-collection-monitor.timer"]
    assert "python3 -m collection_ops.host" in service
    assert "--env-file /root/uzstock/app/.env" in service
    assert "WorkingDirectory=/root/uzstock/app" in service
    assert "OnUnitInactiveSec=30s" in timer
    assert "uzstock-collection-monitor.timer" in workflow[workflow.index("systemctl daemon-reload"):]
    assert "/var/run/docker.sock:" not in workflow
    for job in JOBS.values():
        assert "/etc/systemd/system/" + job.unit in installed
        assert "/etc/systemd/system/" + job.unit.replace(".service", ".timer") in installed


def test_monitor_connects_to_the_published_host_port_not_the_container_port():
    installed, workflow = units()
    # Production regression: the web container exposes 8000 on host port 8001.
    # Read the deployment mapping so changing it cannot silently break monitoring.
    address, port = re.search(r"-p (127\.0\.0\.1):(\d+):8000", workflow).groups()
    service = installed["/etc/systemd/system/uzstock-collection-monitor.service"]
    command = shlex.split(next(line.removeprefix("ExecStart=") for line in service.splitlines()
                              if line.startswith("ExecStart=")))
    assert "--api-url" in command
    assert command[command.index("--api-url") + 1] == f"http://{address}:{port}"


def test_openinfo_filings_watcher_runs_twice_daily_in_tashkent():
    installed, _ = units()
    timer = installed["/etc/systemd/system/uzstock-reports-watch.timer"]
    assert re.findall(r"^OnCalendar=(.+)$", timer, re.MULTILINE) == [
        "*-*-* 12,18:00:00 Asia/Tashkent"
    ]
    overnight = installed["/etc/systemd/system/uzstock-financial-ingestion.timer"]
    assert re.findall(r"^OnCalendar=(.+)$", overnight, re.MULTILINE) == [
        "*-*-* 02:00:00 Asia/Tashkent"
    ]


def test_reported_eps_backfill_only_runs_explicitly_on_the_tested_release():
    _, workflow = units()
    job = workflow.split('  backfill-column-sources:',1)[1].split('  backfill-company-financials:',1)[0]
    assert "inputs.backfill_reported_eps" in job and "'[backfill-reported-eps]'" in job
    assert job.index('test "$(git rev-parse HEAD)"') < job.index('python -u -m financial_ingestion.investor_sweep')
    assert job.index('org.opencontainers.image.revision') < job.index('python -u -m financial_ingestion.investor_sweep')


def test_collector_recovery_starts_existing_units_only_on_the_tested_release():
    _, workflow = units()
    job = workflow.split('  recover-collectors:', 1)[1].split('  backfill-governance:', 1)[0]
    assert "'[recover-collectors]'" in job and 'needs: deploy-production' in job
    assert job.index('test "$(git rev-parse HEAD)"') < job.index('systemctl start --no-block')
    assert job.index('org.opencontainers.image.revision') < job.index('systemctl start --no-block')
    for name in ('terminal-cbu', 'bank-history', 'event-evidence', 'financial-ingestion'):
        assert f'uzstock-{name}.service' in job
    assert 'docker build' not in job


def test_full_financial_history_backfill_runs_paced_only_when_asked_on_the_tested_release():
    _, workflow = units()
    assert "      backfill_financial_history:" in workflow.split("jobs:", 1)[0]
    job = workflow.split('  backfill-financial-history:', 1)[1].split('  refresh-market:', 1)[0]
    assert "inputs.backfill_financial_history" in job and "'[backfill-financial-history]'" in job
    assert 'needs: deploy-production' in job and 'docker build' not in job
    annual = job.index('collector_financials.py --backfill-financials')
    quarterly = job.index('collector_financials.py --backfill-quarters')
    for run in (annual, quarterly):
        assert job.index('test "$(git rev-parse HEAD)"') < run
        assert job.index('org.opencontainers.image.revision') < run
    # Several thousand openinfo reads: slower than the 350 ms default, so the
    # site's own reads never trip the shared 403/429 pause.
    pace = re.findall(r"OPENINFO_MIN_INTERVAL_MS=(\d+)", job)
    assert len(pace) == 2 and all(int(ms) >= 1000 for ms in pace)
    # One failed filing must not cost the quarterly pass.
    assert "|| status=1" in job[annual:quarterly]
    assert int(re.search(r"timeout-minutes: (\d+)", job).group(1)) >= 180


def test_release_retires_the_nightly_financial_backup_and_keeps_the_postgres_one():
    """It copied the 1.3 GB catalog beside itself and failed every night from 01.11.2026,
    leaving each copy behind. The off-site job takes its own snapshot of that database."""
    import re
    from pathlib import Path
    workflow = (Path(__file__).parents[1] / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    assert "/etc/systemd/system/uzstock-financial-backup." not in workflow
    retired = re.search(r"for retired in (uzstock-intraday [^;]+); do", workflow).group(1).split()
    assert "uzstock-financial-backup" in retired
    enabled = re.search(r"for timer in ((?:(?!; do).)+); do\s+systemctl enable --now", workflow, re.S).group(1)
    enabled = enabled.rsplit("for timer in", 1)[-1]
    assert "uzstock-financial-backup.timer" not in enabled
    assert "uzstock-postgres-backup.timer" in enabled
