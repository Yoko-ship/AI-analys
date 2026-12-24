"""One quotes timer preserves closing collections and recovery windows.

09.10.2026 both Friday runs (16:10 and 21:30) failed and the board kept
Thursday's session all weekend. The single idempotent --trades-only worker
keeps both closing runs, evening recovery and the daily morning check.
"""
import ast
import shutil
import subprocess
import textwrap
from pathlib import Path

import pytest


def _units():
    workflow = Path(".github/workflows/ci.yml").read_text(encoding="utf-8")
    start = workflow.index("          def worker(")
    end = workflow.index("          for name, content in units.items():", start)
    source = textwrap.dedent(workflow[start:end])
    ast.parse(source)
    namespace = {}
    exec(compile(source, "VPS workers", "exec"), namespace)
    return workflow, namespace["units"]


def test_one_quotes_worker_keeps_close_final_and_recovery_schedules():
    workflow, units = _units()
    service = units["/etc/systemd/system/uzstock-quotes-catchup.service"]
    assert "python collector_financials.py --trades-only" in service
    # It shares the openinfo pause and request count with every other reader.
    assert "-v uzstock_data:/app/data" in service
    timer = units["/etc/systemd/system/uzstock-quotes-catchup.timer"]
    calendars = [line.split("=", 1)[1] for line in timer.splitlines() if line.startswith("OnCalendar=")]
    # 09:30 every day (Sunday too, so a lost Friday does not wait for Monday),
    # then 18:00 and 23:30 Tashkent — each past the 60-minute openinfo pause
    # after the 16:10 and 21:30 runs it backs up.
    assert calendars == ["*-*-* 04:30:00", "Mon..Sat *-*-* 11:10:00", "Mon..Sat *-*-* 13:00:00",
                         "Mon..Sat *-*-* 16:30:00", "Mon..Sat *-*-* 18:30:00"]
    # Stopped before the image is replaced, re-enabled after, and counted as a
    # running collector by the manual refresh.
    assert "systemctl start uzstock-quotes-catchup.service" in workflow
    for old in ("quotes-1610", "quotes-2130"):
        assert f"/etc/systemd/system/uzstock-{old}.service" not in units
        assert f"/etc/systemd/system/uzstock-{old}.timer" not in units
    retired = workflow.split("for retired in uzstock-intraday ", 1)[1].split("; do", 1)[0].split()
    assert {"uzstock-quotes-1300", "uzstock-quotes-1610", "uzstock-quotes-2130"} <= set(retired)


def test_intraday_bars_remain_an_independent_small_collection():
    _, units = _units()
    timer = units["/etc/systemd/system/uzstock-hourly-bars.timer"]
    assert [line for line in timer.splitlines() if line.startswith("OnCalendar=")] == [
        "OnCalendar=Mon..Sat *-*-* 06..11:05:00"]
    assert "--intraday-only" in units["/etc/systemd/system/uzstock-hourly-bars.service"]


def test_live_board_reads_uzse_every_two_minutes_of_the_session():
    workflow, units = _units()
    service = units["/etc/systemd/system/uzstock-live-board.service"]
    assert "python collector_financials.py --live-board" in service
    # One request a run, in the queue every uzse reader shares.
    assert "-v uzstock_data:/app/data" in service and "-e UZSE_ENABLED=1" in service
    assert "TimeoutStartSec=5min" in service
    timer = units["/etc/systemd/system/uzstock-live-board.timer"]
    assert [line for line in timer.splitlines() if line.startswith("OnCalendar=")] == [
        "OnCalendar=Mon..Sat *-*-* 05..10:00/2:00", "OnCalendar=Mon..Sat *-*-* 11:00,02,04:00"]
    # Stopped before the image changes, started again after it.
    assert workflow.count("uzstock-live-board.timer") >= 2
    assert "uzstock-live-board.service" in workflow[:workflow.index("def worker(")]


def test_every_server_worker_pins_uzse_to_the_shared_rate():
    # uzse.uz blocked the host after ~30 crawls a day and lifted the block on
    # 25 requests a minute. The queue every process shares is a file in the
    # data volume, so only a worker that mounts it may ask uzse.uz at all, and a
    # server .env can neither switch that nor raise the rate (docker's -e beats
    # --env-file).
    _, units = _units()
    workers = {name: unit for name, unit in units.items()
               if "docker run" in unit and "--env-file /root/uzstock/worker.env" in unit}
    assert workers
    for name, unit in workers.items():
        run = next(line for line in unit.splitlines() if line.startswith("ExecStart=/snap/bin/docker run"))
        tail = run.split("--env-file /root/uzstock/worker.env", 1)[1]
        if "-v uzstock_data:/app/data" in run:
            assert " -e UZSE_ENABLED=1 -e UZSE_MAX_PER_MINUTE=25 " in tail, name
        else:
            assert " -e UZSE_ENABLED=0 " in tail and "UZSE_ENABLED=1" not in run, name


def test_market_passes_have_time_for_uzse_at_25_a_minute():
    # ~114 feed pages plus two pages per board security: ~17 minutes of waiting.
    _, units = _units()
    assert "TimeoutStartSec=60min" in units["/etc/systemd/system/uzstock-quotes-catchup.service"]
    assert "TimeoutStartSec=120min" in units["/etc/systemd/system/uzstock-collector.service"]


@pytest.mark.skipif(not shutil.which("systemd-analyze"), reason="systemd is on the CI runner, not every laptop")
def test_every_timer_calendar_is_one_systemd_accepts():
    # A calendar systemd refuses leaves the timer unloaded, and the release
    # fails at `systemctl is-active` after the site has already been replaced.
    _, units = _units()
    calendars = {line.split("=", 1)[1] for unit in units.values()
                 for line in unit.splitlines() if line.startswith("OnCalendar=")}
    assert {"Mon..Sat *-*-* 05..10:00/2:00", "Mon..Sat *-*-* 11:00,02,04:00"} <= calendars
    for calendar in sorted(calendars):
        result = subprocess.run(["systemd-analyze", "calendar", calendar], capture_output=True, text=True)
        assert result.returncode == 0, (calendar, result.stderr)
