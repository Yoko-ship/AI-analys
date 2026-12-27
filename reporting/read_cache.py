"""Reuse completed reports while their saved inputs and review decisions agree."""
from collections import OrderedDict
from contextvars import Context
import logging
import os
from pathlib import Path
import pickle
from threading import Event, Lock, RLock, Thread
from time import monotonic
from typing import Any, NamedTuple
import zlib

from pydantic import TypeAdapter

import dbx
import issuer_financials as financials
import securities_catalog
from admin_control import rules
from catalogue import market_store, read_batch
import catalogue.version as catalogue_version
from catalogue.storage import _catalog_db_path
from collectors.openinfo import cache, settings
from financial_analysis.sector_numbers import digest
from server.metrics import checked as checked_rows
from . import store

logger = logging.getLogger(__name__)
CONFIG_DIR = Path(__file__).resolve().parents[1] / 'config'
# A kept report younger than this is served as it is. An older one is served
# too, while the next is made behind it: for three hours, or for a quarter of one
# once the company's own prices have moved.
FRESH_S, MOVED_S, STALE_S = 5 * 60, 15 * 60, 3 * 60 * 60
# Reports kept ready are made again at this age; one that could not be made is
# tried again after an hour; one nobody has asked for in a day is let go.
REMAKE_S, RETRY_S, ASKED_S = 2 * 60 * 60, 60 * 60, 24 * 60 * 60
KEPT = 256
# The next report is begun when the reader has theirs: both share a processor.
BEHIND_DELAY_S = 2
# What trading and repeated saves change in an issuer. The rest says which
# question is asked: with the time of a save in it, each refresh of the market
# board made every report another question.
_PRICES = {'last_price', 'close_price', 'last_trade_date', 'max_volume', 'max_volume_date', 'max_quantity'}
_SAVED = {'updated_at', 'last_synced_at'}


class Kept(NamedTuple):
    revision: tuple  # see `_revision`
    workbooks: dict  # those it was made of, as they were (`cache.watch`)
    moved: str  # the prices it was made with
    made: float
    report: bytes  # pickled: each reader gets a copy of their own
    body: bytes  # the same as the route sends it


_JSON = TypeAdapter(dict[str, Any])


_entries: OrderedDict[str, Kept] = OrderedDict()
_asked: dict[tuple, float] = {}  # (ticker, standard, period, scope, lang) → when a reader last did
_questions: dict[tuple, tuple[str, dict]] = {}  # the same → (its key, the issuer it was made for)
_due: dict[tuple, float] = {}  # the same → when `due` names it again
_behind: dict[str, Thread] = {}
_lock = RLock()
_one_behind = Lock()
_hurry = Event()
_build_locks = [RLock() for _ in range(32)]


def get_or_build(issuer, standard, period, scope, lang, build):
    # File revisions cover SQLite writers in other processes, including imports.
    # PostgreSQL has no file to look at: there the catalogue's own key stands for
    # the figures, and it covers the issuer's separate NSBU filings only.
    if not _covered(standard, scope):
        return build()[0]
    key = _key(issuer, standard, period, scope, lang)
    with _lock:
        _asked[issuer['ticker'], standard, period, scope, lang] = monotonic()
    revision = lambda: _revision(issuer, standard, scope, lang)
    now = _revision(issuer, standard, scope, lang, catalogue_version.shared_state() if _by_rows(standard, scope) else None)
    kept = _current(key, now)
    if kept and (age := monotonic() - kept.made) > FRESH_S:
        if age > STALE_S or (age > MOVED_S and kept.moved != _prices(issuer)):
            kept = None
        else:
            _make_behind(key, issuer, revision, build)
    if kept:
        return _report(kept)
    lock = _build_locks[int(key[:8], 16) % len(_build_locks)]
    if not lock.acquire(blocking=False):
        lock.acquire()
        now = revision()  # it may have changed while another reader's was made
    try:
        kept = _current(key, now)
        if kept and monotonic() - kept.made <= FRESH_S:
            return _report(kept)
        report = _make(key, issuer, now, revision, build)[0]
        _remember(key, issuer, standard, period, scope, lang)
        return report
    finally:
        lock.release()


def ready(ticker, standard, period, scope, lang, build, note):
    """The kept answer as it is sent, or None when it has to be read. It saves
    the look-up of the company and trusts the check of the figures made in
    the last minute; decisions are checked each time.
    `note['why']` tells why there is none."""
    question = ticker.strip().upper(), standard, period, scope, lang
    with _lock:
        found = _questions.get(question) if _covered(standard, scope) else None
    if not found:
        note['why'] = 'new'
        return None
    key, issuer = found
    figures = catalogue_version.recent() if _by_rows(standard, scope) else None
    kept = _current(key, _revision(issuer, standard, scope, lang, figures), note)
    if kept is None:
        return None
    if (age := monotonic() - kept.made) > FRESH_S:
        if age > STALE_S or (age > MOVED_S and kept.moved != _prices(issuer)):
            note['why'] = 'age' if age > STALE_S else 'prices'
            return None
        _make_behind(key, issuer, lambda: _revision(issuer, standard, scope, lang), build)
    with _lock:
        _asked[question] = monotonic()
    return kept.body


def refresh(issuer, standard, period, scope, lang, build):
    """Make a report nobody is waiting for, if the kept one is no longer good.
    False: it cannot be kept as things stand."""
    key = _key(issuer, standard, period, scope, lang)
    revision = lambda: _revision(issuer, standard, scope, lang)
    now = _revision(issuer, standard, scope, lang, catalogue_version.shared_state() if _by_rows(standard, scope) else None)
    kept = _current(key, now)
    age = monotonic() - kept.made if kept else None
    if kept and (age <= FRESH_S or (age <= REMAKE_S and kept.moved == _prices(issuer))):
        return True
    with _build_locks[int(key[:8], 16) % len(_build_locks)]:
        kept = _current(key, now)
        if kept and monotonic() - kept.made <= FRESH_S:
            return True  # a reader's was made meanwhile
        complete = _make(key, issuer, now, revision, build)[1]
        _remember(key, issuer, standard, period, scope, lang)
        return complete


def _remember(key, issuer, *asked):
    with _lock:
        for question in [q for q, (known, _) in _questions.items() if known not in _entries]:
            del _questions[question]
        if key in _entries:
            _questions[issuer['ticker'].upper(), *asked] = key, issuer


def due(published):
    """The questions to keep answered, longest unchecked first: those readers
    ask, and those with a published report."""
    at = monotonic()
    with _lock:
        for question in [q for q, asked in _asked.items() if at - asked > ASKED_S]:
            del _asked[question]
        wanted = [q for q in dict.fromkeys([*_asked, *published]) if _covered(q[1], q[3])][:KEPT]
        for question in _due.keys() - set(wanted):
            del _due[question]
        return sorted((q for q in wanted if _due.get(q, 0) <= at), key=lambda q: _due.get(q, 0))


def checked(question, ready):
    with _lock:
        _due[question] = monotonic() + (FRESH_S if ready else RETRY_S)


def settle():
    """Wait for the reports being made behind readers."""
    _hurry.set()
    for thread in list(_behind.values()):
        thread.join()
    _hurry.clear()


def clear():
    settle()
    with _lock:
        for kept in (_entries, _asked, _questions, _due):
            kept.clear()


def _by_rows(standard, scope):
    """Whether `catalogue.version` covers all such a report is made of."""
    return (standard, scope) == ('nsbu', 'separate')


def _covered(standard, scope):
    return _by_rows(standard, scope) or dbx.backend() == dbx.SQLITE


def _key(issuer, standard, period, scope, lang):
    volatile = _PRICES | _SAVED
    identity = {name: {k: v for k, v in value.items() if k not in volatile} if isinstance(value, dict) else value
                for name, value in issuer.items()}
    return digest([identity, standard, period, scope, lang,
                   os.getenv('SECTOR_ANALYSIS_DB'), os.getenv('ADMIN_CONTROL_DB')])


def _current(key, revision, note=None):
    note = {} if note is None else note
    with _lock:
        kept = _entries.get(key)
        if kept:
            _entries.move_to_end(key)
    if kept is None:
        note['why'] = 'new'
    elif kept.revision != revision:
        note['why'] = _moved(kept.revision, revision)
    elif not cache.unchanged(kept.workbooks):
        note['why'] = 'workbooks'
    else:
        return kept
    return None


def _moved(was, now):
    """What changed between two revisions, the figures table by table."""
    (old, *_), (new, *_) = was, now
    tables = isinstance(old, dict) and isinstance(new, dict)
    return '+'.join([
        *(name for name in ({**old, **new} if tables else ()) if old.get(name) != new.get(name)),
        *(name for name, a, b in zip(('figures', 'files', 'decisions'), was, now)
          if a != b and not (tables and name == 'figures'))])


def _report(kept):
    return pickle.loads(zlib.decompress(kept.report))


def _make(key, issuer, before, revision, build):
    moved = _prices(issuer)
    with cache.watch() as workbooks:
        report, complete = build()
    if not complete:
        with _lock:
            _entries.pop(key, None)  # the reader must see what it is now
    # Never label an old result with inputs that changed during preparation.
    elif before == revision() and cache.unchanged(workbooks):
        kept = Kept(before, workbooks, moved, monotonic(),
                    zlib.compress(pickle.dumps(report), 1), _JSON.dump_json(report, by_alias=True))
        with _lock:
            _entries[key] = kept
            _entries.move_to_end(key)
            while len(_entries) > KEPT:
                _entries.popitem(last=False)
    return report, complete


def _make_behind(key, issuer, revision, build):
    def run():
        try:
            _hurry.wait(BEHIND_DELAY_S)
            with _one_behind, _build_locks[int(key[:8], 16) % len(_build_locks)], read_batch.scope():
                _make(key, issuer, revision(), revision, build)
        except Exception:  # the kept report stands; the next reader tries again
            logger.exception('remaking the analysis of %s failed', issuer['ticker'])
        finally:
            with _lock:
                _behind.pop(key, None)

    with _lock:
        if key in _behind:
            return
        # A context of its own: not the request's batch of what it has read.
        _behind[key] = Thread(target=Context().run, args=(run,), name='analysis-behind', daemon=True)
        _behind[key].start()


def _prices(issuer):
    """The company's own prices and share counts, all classes of its shares."""
    tickers = {issuer['ticker'], *(issuer.get('tickers') or ())}
    family = str(issuer.get('isin') or '')[:7]
    own = lambda row: row.get('ticker') in tickers or (family and str(row.get('isin') or '').startswith(family))
    rows = [{k: v for k, v in row.items() if k not in _SAVED}
            for stored in (market_store.get_all_quotes(), market_store.get_all_listings())
            for row in stored.values() if own(row)]
    security = issuer.get('security') or {}
    return digest([sorted(map(str, rows)), {k: str(security.get(k)) for k in sorted(_PRICES)}])


def _revision(issuer, standard, scope, lang, figures=None):
    """(the figures, the day and the other files, the decisions) a report depends on. The
    workbooks are not here: each report has its own (`Kept.workbooks`), and one
    is saved somewhere every few minutes."""
    return (catalogue_version.of(issuer, figures) if _by_rows(standard, scope) else _files(),
            digest([financials.now().date().isoformat(), settings.EXCEL_PARSER_VERSION, settings.EXCEL_CACHE_TTL_SECONDS,
                    [cache.file_stamp(path) for path in sorted(CONFIG_DIR.glob('*.json'))]]),
            digest([_decisions(issuer, standard, scope, lang), checked_rows.lines_at_hand(issuer['ticker']) if _by_rows(standard, scope) else None]))


def _files():
    """The two SQLite files: any write there counts, whoever's it is."""
    paths = [Path(str(database) + suffix) for database in (_catalog_db_path(), securities_catalog.DB_PATH)
             for suffix in ('', '-wal', '-journal')]
    return digest([cache.file_stamp(path) for path in paths])


def _decisions(issuer, standard, scope, lang):
    partition = standard if scope != 'consolidated' else f'{standard}/consolidated'
    with store.connect() as connection:
        holds = [dict(row) for row in connection.execute(
            'SELECT * FROM sector_publication_holds WHERE issuer_id=? AND language=? AND standard=?',
            (str(issuer['id']), lang, partition)).fetchall()]
        overrides = [dict(row) for row in connection.execute(
            'SELECT * FROM sector_overrides WHERE issuer_id=? ORDER BY version',
            (str(issuer['id']),)).fetchall()]
    return [rules.active(), holds, overrides]
