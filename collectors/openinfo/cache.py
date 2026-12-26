"""Openinfo cache operations with explicit dependencies."""
from __future__ import annotations
from collections import OrderedDict
from contextvars import ContextVar
import copy
import gzip
import hashlib
from typing import Any

from pathlib import Path
import collectors.openinfo.settings as collectors_openinfo_settings
import json
import os
import shutil
import threading
import time
import uuid
from contextlib import contextmanager


_EXCEL_CACHE_LOCK = threading.Lock()  # what this process has parsed
_WRITE_LOCK = threading.Lock()


@contextmanager
def _cache_writer():
    """Serialize read/modify/replace across the web and collector processes."""
    with _WRITE_LOCK:
        with _excel_cache_file().with_suffix('.lock').open('a+b') as lock:
            if os.name == 'posix':
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                yield
            finally:
                if os.name == 'posix':
                    fcntl.flock(lock, fcntl.LOCK_UN)


def _excel_cache_file() -> Path:
    path = collectors_openinfo_settings.EXCEL_CACHE_PATH
    if not path.is_absolute():
        path = Path.cwd() / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


# One workbook to a file. They were one 39 MB file that every save rewrote and
# the next reader parsed whole, holding up every other request meanwhile.
KEPT = 500
_PARSED_KEPT = 64
_parsed: OrderedDict[str, tuple[tuple, dict[str, Any]]] = OrderedDict()  # path → (which version of the file, its entry)
_split_lock = threading.Lock()


def entries_dir() -> Path:
    path = _excel_cache_file()
    folder = path.with_name(path.name + '.entries')
    if not folder.exists():
        with _split_lock:
            if not folder.exists():
                _split(path, folder)
    return folder


def _split(path: Path, folder: Path) -> None:
    """Once: give each workbook of the old single file a file of its own. The
    old one stays as it is, for a return to the previous release."""
    try:
        entries = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        entries = {}
    draft = folder.with_name(f'{folder.name}.{uuid.uuid4().hex}.tmp')
    draft.mkdir()
    for url, entry in (entries.items() if isinstance(entries, dict) else ()):
        _write(draft / _entry_name(url), entry)
    try:
        draft.rename(folder)
    except OSError:  # another process was first
        shutil.rmtree(draft, ignore_errors=True)


def _entry_name(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest() + '.json'


def _write(path: Path, entry: dict[str, Any]) -> None:
    """Whole or not at all: a reader never sees half a file. Its time is when
    the workbook was read, which is what decides who leaves first."""
    tmp = path.with_name(f'{path.name}.{uuid.uuid4().hex}.tmp')
    try:
        with tmp.open('w', encoding='utf-8') as fh:
            fh.write(json.dumps(entry, ensure_ascii=False))
            fh.flush()
            os.fsync(fh.fileno())  # rename is only atomic once the bytes are down
        read_at = float(entry.get('cached_at') or 0)
        os.utime(tmp, (read_at, read_at))
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _save_entry(url: str, entry: dict[str, Any]) -> None:
    try:
        _write(entries_dir() / _entry_name(url), entry)
    except Exception:
        collectors_openinfo_settings.logger.exception("excel cache write failed; keeping the previous file")


_watched: ContextVar[dict[str, tuple] | None] = ContextVar('workbooks_read', default=None)


@contextmanager
def watch():
    """The workbooks read inside, each as it was before its first reading, for
    `unchanged`: what is made of them can tell when one changes."""
    read: dict[str, tuple] = {}
    token = _watched.set(read)
    try:
        yield read
    finally:
        _watched.reset(token)


def unchanged(read: dict[str, tuple]) -> bool:
    """A workbook saved again as it was, or moved to the archive, is the same."""
    for name, (stamps, content) in list(read.items()):
        if (now := _stamps(name)) != stamps:
            if _content(name) != content:
                return False
            read[name] = now, content  # not to be read again next time
    return True


def _note(url: str) -> None:
    read, name = _watched.get(), Path(_entry_name(url)).stem
    if read is not None and name not in read:
        read[name] = _stamps(name), _content(name)


def _places(name: str) -> tuple[Path, Path]:
    return entries_dir() / f'{name}.json', _retained_dir() / f'{name}.json.gz'


def _stamps(name: str) -> tuple:
    return tuple(file_stamp(path) for path in _places(name))


def _content(name: str) -> str | None:
    """What readers get of a workbook, whichever place it is in. When it was
    read, or tried, is not part of it; that the last try failed is."""
    entry, archived = _places(name)
    if (item := _load(entry)) is not None:
        payload, failed = item.get('payload') or {}, item.get('refresh_failed')
    elif (payload := _load_retained(archived)) is not None:
        failed = payload.get('refresh_failed')
    else:
        return None
    payload = {key: value for key, value in payload.items() if key not in ('from_cache', 'refresh_failed')}
    return hashlib.sha256(json.dumps([payload, bool(failed)], sort_keys=True).encode()).hexdigest()


def file_stamp(path: Path) -> tuple:
    try:
        stat = path.stat()
        return str(path.resolve()), stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns
    except FileNotFoundError:
        return str(path.resolve()), None


def _entry(url: str) -> dict[str, Any] | None:
    """One workbook's entry. Never edit it."""
    _note(url)
    return _load(entries_dir() / _entry_name(url))


def _load(path: Path) -> dict[str, Any] | None:
    """An entry, parsed again only when its file changes."""
    try:
        stat = path.stat()
        version = (stat.st_ino, stat.st_ctime_ns, stat.st_mtime_ns, stat.st_size)
        with _EXCEL_CACHE_LOCK:
            kept = _parsed.get(str(path))
            if kept and kept[0] == version:
                _parsed.move_to_end(str(path))
                return kept[1]
        entry = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(entry, dict):
        return None
    with _EXCEL_CACHE_LOCK:
        _parsed[str(path)] = (version, entry)
        while len(_parsed) > _PARSED_KEPT:
            _parsed.popitem(last=False)
    return entry


def _drop_oldest() -> None:
    """Keep the folder bounded. Catalog-bound filings remain available to
    offline readers after unrelated downloads evict them."""
    files = sorted(entries_dir().glob('*.json'), key=lambda path: path.stat().st_mtime)
    for path in files[:-KEPT]:
        try:
            _retain(_retained_dir() / (path.stem + '.json.gz'), json.loads(path.read_text(encoding='utf-8')))
        except ValueError:
            pass  # unreadable: nothing to retain
        path.unlink(missing_ok=True)


def _get_excel_cache(url: str) -> dict[str, Any] | None:

    if not url or collectors_openinfo_settings.EXCEL_CACHE_TTL_SECONDS <= 0:

        return None

    item = _entry(url)

    if not item:

        return None

    if time.time() - float(item.get("cached_at") or 0) > collectors_openinfo_settings.EXCEL_CACHE_TTL_SECONDS:

        return None

    payload = item.get("payload")

    if isinstance(payload, dict):

        # A deep copy: callers used to receive a freshly parsed object and may

        # change it; the shared parse must stay as it is on disk.

        payload = copy.deepcopy(payload)

        payload["from_cache"] = True
        if item.get('refresh_failed'):
            payload['refresh_failed'] = True

        return payload

    return None


def _retained_dir() -> Path:
    cache_path = _excel_cache_file()
    return cache_path.with_name(cache_path.name + '.filings')


def _retained_path(url: str) -> Path:
    return _retained_dir() / (hashlib.sha256(url.encode()).hexdigest() + '.json.gz')


def _read_retained(url: str) -> dict[str, Any] | None:
    _note(url)
    return _load_retained(_retained_path(url))


def _load_retained(path: Path) -> dict[str, Any] | None:
    try:
        with gzip.open(path, 'rt', encoding='utf-8') as archive:
            return json.load(archive)
    except FileNotFoundError:
        return None
    except (ValueError, OSError, EOFError):
        collectors_openinfo_settings.logger.warning('Unreadable retained filing workbook', exc_info=True)
        return None


def _retain(path: Path, entry: dict[str, Any]) -> None:
    payload = entry.get('payload') or {}
    if not (payload.get('ok') and payload.get('financial_revision') and payload.get('content_sha256')
            and payload.get('parser_version') and payload.get('sheets') and not payload.get('warnings')):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    try:
        with gzip.open(tmp, 'wt', encoding='utf-8', compresslevel=1) as archive:
            json.dump({**payload, 'from_cache': True, 'refresh_failed': bool(entry.get('refresh_failed'))},
                      archive, ensure_ascii=False)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def retained_filing_workbook(url: str) -> dict[str, Any] | None:
    """Offline evidence for a catalog revision. Downloaders still honor the cache TTL."""
    if collectors_openinfo_settings.EXCEL_CACHE_TTL_SECONDS <= 0:
        return None
    current = _entry(url)
    if current is None:
        return _read_retained(url)
    payload = current.get('payload') or {}
    if payload.get('financial_revision') and payload.get('content_sha256'):
        return {**copy.deepcopy(payload), 'from_cache': True, 'refresh_failed': bool(current.get('refresh_failed'))}
    return None


def _same_filing_source(previous: dict[str, Any], incoming: dict[str, Any]) -> bool:
    if not (previous.get('financial_revision') and previous.get('content_sha256')
            and incoming.get('content_sha256') and previous.get('parser_version')
            and previous['parser_version'] == incoming.get('parser_version')):
        return False
    if previous['content_sha256'] == incoming['content_sha256']:
        return True
    # Openinfo rewrites the Excel modification timestamp on export. All parsed
    # cells, including source rows outside the mapped metrics, must agree.
    for version in (previous, incoming):
        sheets = version.get('sheets') or []
        if not (version.get('ok') and not version.get('warnings') and sheets
                and version.get('source_coverage', {}).get('complete')
                and version.get('sheet_count') == version.get('sheets_read') == len(sheets)):
            return False
    return (previous.get('reporting_date') == incoming.get('reporting_date')
            and previous['sheets'] == incoming['sheets'])


def _set_excel_cache(url: str, payload: dict[str, Any], *, existing_only: bool = False) -> None:
    if not url or collectors_openinfo_settings.EXCEL_CACHE_TTL_SECONDS <= 0:
        return
    cached_payload = dict(payload)
    cached_payload["from_cache"] = False
    with _cache_writer():
        previous = _entry(url) or {}
        if not cached_payload.get('financial_revision'):
            old = previous.get('payload') if previous else _read_retained(url)
            if old and _same_filing_source(old, cached_payload):
                cached_payload['financial_revision'] = old['financial_revision']
        if existing_only and not previous:
            if cached_payload.get('financial_revision'):
                _retain(_retained_path(url), {'payload': cached_payload})
            else:
                _retained_path(url).unlink(missing_ok=True)
            return
        _save_entry(url, {**previous, "cached_at": time.time(), "payload": cached_payload,
                          "refresh_failed": False})
        # A newer observation supersedes any retained version of this URL.
        _retained_path(url).unlink(missing_ok=True)
        _drop_oldest()


def excel_refresh_due(url: str) -> bool:
    """Recheck same-URL replacements daily, even if headline figures agree."""
    return time.time() - float((_entry(url) or {}).get('cached_at') or 0) >= 86400


def claim_excel_refresh(url: str, revision: str | None = None) -> bool:
    """At most one repair request per URL/revision/hour, including failures."""
    with _cache_writer():
        item = _entry(url)
        if not item:
            return True
        if (item.get('refresh_revision') == revision
                and time.time() - item.get('refresh_attempt_at', 0) < 3600):
            return False
        _save_entry(url, {**item, 'refresh_attempt_at': time.time(), 'refresh_revision': revision})
    return True


def failed_excel_refresh(url: str) -> None:
    with _cache_writer():
        if (item := _entry(url)) is not None:
            _save_entry(url, {**item, 'refresh_failed': True})
