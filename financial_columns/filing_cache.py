"""Parsed filing versions, shared between requests.

One company opening asks several endpoints for the same filings at once, and a
bank's history is megabytes of JSON. A stored version is content-addressed and
never updated, so its parsed form can be reused for as long as it fits. Which
versions are current is still read from the database on every call.

Callers share these objects: build new rows from them, never edit them.
"""
from collections import OrderedDict
import json
from threading import Lock, RLock

# Parsed JSON takes about four times its text in memory: some 60 MB at most,
# three of the longest bank histories.
MAX_TEXT = 16_000_000

_entries = OrderedDict()
_size = 0
_lock = Lock()
_loading = [RLock() for _ in range(32)]


def documents(owner, ids, fetch):
    """The parsed versions in the order of ``ids``; ``fetch`` reads the missing ones.

    ``owner`` names the database and issuer. Simultaneous readers of one issuer
    wait for a single parse instead of each repeating it.
    """
    found = _take(owner, ids)
    if len(found) < len(ids):
        with _loading[hash(owner) % len(_loading)]:
            found |= _take(owner, [i for i in ids if i not in found])
            missing = [i for i in ids if i not in found]
            for version_id, text in fetch(missing) if missing else ():
                found[version_id] = json.loads(text)
                _keep((owner, version_id), found[version_id], len(text))
    # A shallow copy keeps a caller's own top-level fields out of the cache.
    return [dict(found[i]) for i in ids if i in found]


def _take(owner, ids):
    with _lock:
        found = {}
        for version_id in ids:
            entry = _entries.get((owner, version_id))
            if entry:
                _entries.move_to_end((owner, version_id))
                found[version_id] = entry[0]
        return found


def _keep(key, document, length):
    global _size
    with _lock:
        if key in _entries:
            return
        _entries[key] = (document, length)
        _size += length
        while _size > MAX_TEXT:
            _size -= _entries.popitem(last=False)[1][1]


def clear():
    global _size
    with _lock:
        _entries.clear()
        _size = 0
