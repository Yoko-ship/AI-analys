"""PostgreSQL connection ownership for account services."""
import queue
import threading
import time

from psycopg import connect
from psycopg.pq import TransactionStatus
from psycopg.rows import dict_row
from identity import schema, settings


class IdentityDatabase:
    """Account storage. Connections are pooled and reused.

    Every API read checks the member's session, and opening a connection (TCP,
    authentication) cost more than the check itself. ``connect()`` keeps the
    contract callers had with ``psycopg.connect``: ``with db.connect() as conn``
    commits when the block succeeds and rolls back when it raises; the
    connection then goes back to the pool instead of being closed. Held
    without ``with``, ``close()`` returns it to the pool.
    """

    def __init__(self, database_url=None, *, pool_size=8, check_after=30.0, clock=time.monotonic):
        self.database_url = (database_url or settings.DATABASE_URL).strip()
        self._idle = queue.LifoQueue()
        self._pool_size = pool_size
        # A connection idle this long is checked before reuse: the server may
        # have restarted or dropped it in the meantime.
        self._check_after = check_after
        self._clock = clock
        self._lock = threading.Lock()
        if self.database_url:
            schema.initialize(self.connect)
        else:
            settings.logger.warning("DATABASE_URL is not configured; web auth is disabled")

    def connect(self):
        if not self.database_url:
            raise RuntimeError("DATABASE_URL is required for website authentication")
        return _Lease(self, self._acquire())

    def _open(self):
        connection = connect(self.database_url)
        connection.row_factory = dict_row
        return connection

    def _acquire(self):
        while True:
            try:
                connection, idle_since = self._idle.get_nowait()
            except queue.Empty:
                return self._open()
            if self._usable(connection, idle_since):
                return connection
            self._discard(connection)

    def _usable(self, connection, idle_since):
        if connection.closed or connection.broken:
            return False
        if self._clock() - idle_since < self._check_after:
            return True
        try:
            connection.execute("SELECT 1")
            connection.rollback()
            return True
        except Exception:  # noqa: BLE001 — a dropped connection is not an error
            return False

    def _release(self, connection):
        if connection.closed or connection.broken:
            return
        connection.row_factory = dict_row
        if connection.info.transaction_status != TransactionStatus.IDLE:
            try:
                connection.rollback()
            except Exception:  # noqa: BLE001
                self._discard(connection)
                return
        with self._lock:
            if self._idle.qsize() < self._pool_size:
                self._idle.put((connection, self._clock()))
                return
        self._discard(connection)

    @staticmethod
    def _discard(connection):
        try:
            connection.close()
        except Exception:  # noqa: BLE001
            pass


class _Lease:
    """A pooled connection on loan, used like the psycopg connection it wraps."""

    def __init__(self, database, connection):
        object.__setattr__(self, "_database", database)
        object.__setattr__(self, "_connection", connection)
        object.__setattr__(self, "_returned", False)

    def __getattr__(self, name):
        return getattr(self._connection, name)

    def __setattr__(self, name, value):
        setattr(self._connection, name, value)

    def __enter__(self):
        return self._connection

    def __exit__(self, exc_type, exc, tb):
        try:
            if exc_type is None:
                self._connection.commit()
            else:
                self._connection.rollback()
        except Exception:  # noqa: BLE001 — a broken connection is discarded on return
            if exc_type is None:
                self.close()
                raise
        self.close()

    def close(self):
        if not self._returned:
            object.__setattr__(self, "_returned", True)
            self._database._release(self._connection)
