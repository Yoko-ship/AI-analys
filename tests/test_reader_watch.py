"""A process that can no longer serve readers is ended, so that Docker starts it
again (30.12.2026: every reader's thread waited for ever and /health said ok)."""
import asyncio
import threading

import anyio.to_thread
import pytest

from server import reader_watch


class Ended(Exception):
    pass


@pytest.fixture
def quick(monkeypatch):
    def end():
        raise Ended
    monkeypatch.setattr(reader_watch, "EVERY_S", .01)
    monkeypatch.setattr(reader_watch, "WAIT_S", .05)
    monkeypatch.setattr(reader_watch, "_end", end)


def _watch(held: int, seconds: float, release_after: float | None = None):
    async def run():
        limiter = anyio.to_thread.current_default_thread_limiter()
        limiter.total_tokens = 2
        go = threading.Event()
        readers = [asyncio.create_task(anyio.to_thread.run_sync(go.wait)) for _ in range(held)]
        if release_after is not None:
            asyncio.get_running_loop().call_later(release_after, go.set)
        try:
            await asyncio.wait_for(reader_watch.watch(), seconds)
        finally:
            go.set()
            await asyncio.gather(*readers)
    asyncio.run(run())


def test_a_process_whose_readers_all_wait_is_ended(quick):
    with pytest.raises(Ended):
        _watch(held=2, seconds=10)


def test_one_free_thread_is_enough(quick):
    with pytest.raises(asyncio.TimeoutError):
        _watch(held=1, seconds=1)


def test_a_short_rush_is_not_a_freeze(quick):
    with pytest.raises(asyncio.TimeoutError):
        _watch(held=2, seconds=1, release_after=.12)


def test_the_app_starts_the_watch():
    import inspect
    from server import lifecycle
    assert "reader_watch.watch()" in inspect.getsource(lifecycle._on_startup)
