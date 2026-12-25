"""uzse.uz is off unless ``UZSE_ENABLED=1``, and paced to a shared rate when on.

uzse.uz has refused the server since 2026-09-24 (a 502 in 50 ms from its
gateway) after ~30 full crawls a day. The collectors kept asking anyway: the
trade feed, a quote page per security, the listings walk's share counts, the
bond registry — and every uzse session retries a 502 three times with backoff,
so each refused read was four requests to a host that had already said no.
openinfo's execution archive now carries the board (collectors/openinfo/
market_fallback.py), so nothing here needs uzse.uz to run.

One gate for every caller: ``install()`` wraps the transport adapter, so a
request to uzse.uz fails before a socket is opened, whichever module made it.
It raises a ``requests.ConnectionError`` subclass — the failure every caller
already handles as "uzse did not answer", which is exactly what it has been
answering for days — so no code path changes behaviour, it just stops sending.

The block was lifted in December 2026, and the exchange agreed to 25
requests a minute: we ask at most ``UZSE_MAX_PER_MINUTE`` (default 25) times a
minute. That is a limit for
the host, not for one process: the web app and every collector take their turn
from one queue, a slot file in the data directory they all mount. Slots are
``60 / UZSE_MAX_PER_MINUTE`` seconds apart, so no minute holds more than the
limit. The pacing sits on urllib3's connection pool rather than the requests
adapter, because a session's ``Retry`` re-sends inside one adapter call: each
retry reaches uzse.uz too, and each one waits for its own slot.

What the limit costs: the trade feed's two-day window is ~114 pages of 50
trades (measured 2026-12-21), and the quote pass reads two pages per board
security, so one --trades-only run is ~415 requests — about 17 minutes at 25
a minute. During the session the live board adds 2-4 a run, every two minutes,
and at most 41 while it catches up on a session already under way (uzse_deals.py);
the minute bars come out of the same pages. After an evening run the minute
history of older sessions is filled, uzse.uz first and openinfo for a day it does
not return whole: at most two sessions and 20 minutes, so ~500 requests a run,
until 60 days are stored (collectors/financials/trading.py). The days already in
are listed in ``minute-history.json`` in the data directory; without that file
the following evenings read them again. Sessions still waiting for their turn are
shown from openinfo.uz meanwhile, which costs uzse.uz nothing.
The splits of a share are read off its quote page at no cost; for the shares whose
page does not show them, runs from 21:00 ask the page of splits, a fifth of the
shares each evening: ~25 requests a run, five minutes at most (collectors/financials/market.py).
Count the requests a schedule adds before adding one.
"""
from __future__ import annotations

import atexit
import logging
import os
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.connectionpool import HTTPConnectionPool

try:  # the server and macOS; a Windows run paces within its own process only
    import fcntl
except ImportError:  # pragma: no cover
    fcntl = None

log = logging.getLogger(__name__)

HOSTS = ("uzse.uz",)
SLOT_FILE = "uzse-next-slot"
# A slot further ahead than this is not a queue (every waiting request holds
# one slot at most) but a clock that jumped or a damaged file: start afresh
# rather than have every process sleep until then.
STALE_AHEAD_SECONDS = 600.0


def enabled() -> bool:
    return os.getenv("UZSE_ENABLED", "0").strip().lower() in {"1", "true", "yes", "on"}


def max_per_minute() -> float:
    try:
        return max(0.0, float(os.getenv("UZSE_MAX_PER_MINUTE", "25")))
    except ValueError:
        return 25.0


def interval() -> float:
    """Seconds between two uzse.uz requests from this host; 0 = unpaced."""
    limit = max_per_minute()
    return 60.0 / limit if limit > 0 else 0.0


class UzseDisabled(requests.ConnectionError):
    """uzse.uz is switched off (UZSE_ENABLED is not set)."""


def _host_is_uzse(host: str | None) -> bool:
    host = (host or "").lower().rstrip(".")
    return any(host == h or host.endswith("." + h) for h in HOSTS)


def is_uzse(url: str) -> bool:
    return _host_is_uzse(urlsplit(str(url)).hostname)


def _state_dir() -> Path:
    try:
        from db import APP_DATA_DIR
        return Path(APP_DATA_DIR)
    except Exception:  # noqa: BLE001 — a bare script still paces in its own process
        return Path(os.getenv("APP_DATA_DIR") or Path(__file__).with_name("data"))


_SLOT_LOCK = threading.Lock()
_local_next = 0.0   # this process's own queue, used when the shared file is out of reach
_sent = 0
_waited = 0.0


def _read_slot(fh, now: float) -> float:
    fh.seek(0)
    try:
        value = float(fh.read().strip() or 0)
    except ValueError:
        return 0.0
    return value if value - now <= STALE_AHEAD_SECONDS else 0.0


def reserve(now: float | None = None) -> float:
    """Claim the next free slot (epoch seconds) in the queue every process shares."""
    global _local_next
    now = time.time() if now is None else now
    step = interval()
    with _SLOT_LOCK:
        slot = max(now, _local_next)
        try:
            if fcntl is None:
                raise OSError("no file locks on this platform")
            path = _state_dir() / SLOT_FILE
            path.parent.mkdir(parents=True, exist_ok=True)
            with open(path, "a+", encoding="utf-8") as fh:
                fcntl.flock(fh, fcntl.LOCK_EX)
                try:
                    slot = max(slot, _read_slot(fh, now))
                    fh.seek(0)
                    fh.truncate()
                    fh.write(repr(slot + step))
                    fh.flush()
                finally:
                    fcntl.flock(fh, fcntl.LOCK_UN)
        except OSError as exc:
            log.debug("uzse pacing within this process only: %s", exc)
        _local_next = slot + step
    return slot


def pace() -> None:
    """Wait for this request's slot."""
    global _sent, _waited
    if interval() <= 0:
        return
    wait = reserve() - time.time()
    if wait > 0:
        time.sleep(wait)
    with _SLOT_LOCK:
        _sent += 1
        _waited += max(0.0, wait)


@atexit.register
def _report_run() -> None:
    if _sent:
        log.info("uzse: %d requests from this process, %.0f s spent waiting for the %g-a-minute limit",
                 _sent, _waited, max_per_minute())


_original_send = HTTPAdapter.send
_original_urlopen = HTTPConnectionPool.urlopen
_warned = False


def _gated_send(self, request, *args, **kwargs):
    global _warned
    if not enabled() and is_uzse(request.url):
        if not _warned:
            log.warning("uzse.uz is switched off (UZSE_ENABLED=0); not requesting %s", request.url)
            _warned = True
        raise UzseDisabled(f"uzse.uz is switched off (UZSE_ENABLED=0): {request.url}", request=request)
    return _original_send(self, request, *args, **kwargs)


def _paced_urlopen(self, method, url, *args, **kwargs):
    # urllib3 calls urlopen again for every retry and same-host redirect, so
    # each request that goes on the wire passes here once.
    if _host_is_uzse(self.host):
        pace()
    return _original_urlopen(self, method, url, *args, **kwargs)


def install() -> None:
    """Idempotent: route every requests transport through the gate and the pace."""
    if HTTPAdapter.send is not _gated_send:
        HTTPAdapter.send = _gated_send
    if HTTPConnectionPool.urlopen is not _paced_urlopen:
        HTTPConnectionPool.urlopen = _paced_urlopen


install()
